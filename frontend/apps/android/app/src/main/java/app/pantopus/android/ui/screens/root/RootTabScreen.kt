@file:Suppress("LargeClass", "LongMethod", "TooManyFunctions")

package app.pantopus.android.ui.screens.root

import android.content.Context
import android.net.Uri
import android.widget.Toast
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.Scaffold
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NamedNavArgument
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import app.pantopus.android.BuildConfig
import app.pantopus.android.core.LaunchFeature
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.core.perf.ScreenTiming
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.core.security.SecureScreenEffect
import app.pantopus.android.core.security.SensitiveScreenGuard
import app.pantopus.android.data.ai.AIComposerDraft
import app.pantopus.android.data.ai.AIComposerDrafts
import app.pantopus.android.data.ai.AIScreenContext
import app.pantopus.android.data.api.models.businesses.BusinessAccessDto
import app.pantopus.android.data.api.models.businesses.BusinessPermission
import app.pantopus.android.data.api.models.insights.InsightActionDto
import app.pantopus.android.data.api.models.mailbox.CardSheetKind
import app.pantopus.android.data.api.models.mailbox.CardSheetList
import app.pantopus.android.data.api.models.saved.SavedItemDto
import app.pantopus.android.data.api.models.universalsearch.GoToPlaceDto
import app.pantopus.android.data.businesses.BusinessBeaconSource
import app.pantopus.android.data.businesses.BusinessWaiting
import app.pantopus.android.data.businesses.PosReturn
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.mailbox.HolidayCardsRepository
import app.pantopus.android.data.mailbox.MailboxRepository
import app.pantopus.android.data.pulse.MADE_FROM_KEY
import app.pantopus.android.data.pulse.MADE_FROM_PULSE
import app.pantopus.android.data.pulse.MADE_ON_WORDS
import app.pantopus.android.sharein.ShareInCardPhoto
import app.pantopus.android.sharein.ShareInDestination
import app.pantopus.android.sharein.ShareInLanding
import app.pantopus.android.sharein.ShareInPlaces
import app.pantopus.android.sharein.ShareInPlansScreen
import app.pantopus.android.sharein.ShareInRequest
import app.pantopus.android.ui.components.ClosesKeyboardOnNavigation
import app.pantopus.android.ui.components.CreateAskEntry
import app.pantopus.android.ui.components.CreateAskEntryHolder
import app.pantopus.android.ui.components.CutoutBand
import app.pantopus.android.ui.components.EmailFallbackDialog
import app.pantopus.android.ui.components.ErrorState
import app.pantopus.android.ui.components.InviteLinks
import app.pantopus.android.ui.components.MessagesEntry
import app.pantopus.android.ui.components.MessagesEntryHolder
import app.pantopus.android.ui.components.NavigationDrawer
import app.pantopus.android.ui.components.NavigationDrawerAccess
import app.pantopus.android.ui.components.NavigationDrawerActiveNow
import app.pantopus.android.ui.components.NavigationDrawerBusinessState
import app.pantopus.android.ui.components.NavigationDrawerContext
import app.pantopus.android.ui.components.NavigationDrawerDestination
import app.pantopus.android.ui.components.NavigationDrawerOwnerChip
import app.pantopus.android.ui.components.NavigationDrawerPersonalCounts
import app.pantopus.android.ui.components.NavigationDrawerSwitchChoice
import app.pantopus.android.ui.components.NavigationDrawerSwitchTarget
import app.pantopus.android.ui.components.NavigationDrawerSwitcher
import app.pantopus.android.ui.components.NotificationsEntry
import app.pantopus.android.ui.components.NotificationsEntryHolder
import app.pantopus.android.ui.components.OfflineBannerHost
import app.pantopus.android.ui.components.RefreshOnStoreChange
import app.pantopus.android.ui.components.composeEmail
import app.pantopus.android.ui.components.openMailto
import app.pantopus.android.ui.components.shareText
import app.pantopus.android.ui.guidance.GuidanceAction
import app.pantopus.android.ui.guidance.GuidanceFlags
import app.pantopus.android.ui.guidance.GuidancePlaceShows
import app.pantopus.android.ui.guidance.GuidanceScreen
import app.pantopus.android.ui.guidance.GuidanceSpot
import app.pantopus.android.ui.guidance.GuidanceSpotFacts
import app.pantopus.android.ui.guidance.GuidanceTipsScreen
import app.pantopus.android.ui.guidance.LocalGuidance
import app.pantopus.android.ui.screens._internal.TokenGalleryScreen
import app.pantopus.android.ui.screens.audience_profile.AudienceProfileScreen
import app.pantopus.android.ui.screens.audience_profile.AudienceProfileViewModel
import app.pantopus.android.ui.screens.audience_profile.broadcast_detail.BROADCAST_DETAIL_ID_KEY
import app.pantopus.android.ui.screens.audience_profile.broadcast_detail.BroadcastDetailScreen
import app.pantopus.android.ui.screens.audience_profile.compose_broadcast.ComposeBroadcastScreen
import app.pantopus.android.ui.screens.audience_profile.edit_persona.EDIT_PERSONA_CREATE_ARG
import app.pantopus.android.ui.screens.audience_profile.edit_persona.EditPersonaScreen
import app.pantopus.android.ui.screens.beacon_profile.BEACON_HANDLE_KEY
import app.pantopus.android.ui.screens.beacon_profile.BeaconProfileScreen
import app.pantopus.android.ui.screens.business_profile.BUSINESS_PROFILE_BAG_KEY
import app.pantopus.android.ui.screens.business_profile.BUSINESS_PROFILE_BUSINESS_ID_KEY
import app.pantopus.android.ui.screens.business_profile.BUSINESS_PROFILE_ITEM_KEY
import app.pantopus.android.ui.screens.business_profile.BUSINESS_PROFILE_MARK_KEY
import app.pantopus.android.ui.screens.business_profile.BUSINESS_PROFILE_OFFER_KEY
import app.pantopus.android.ui.screens.business_profile.BUSINESS_PROFILE_PAGE_SLUG_KEY
import app.pantopus.android.ui.screens.business_profile.BUSINESS_PROFILE_PICKUP_KEY
import app.pantopus.android.ui.screens.business_profile.BUSINESS_PROFILE_PLACE_KEY
import app.pantopus.android.ui.screens.business_profile.BUSINESS_PROFILE_PREFILL_KEY
import app.pantopus.android.ui.screens.business_profile.BUSINESS_PROFILE_REVIEW_KEY
import app.pantopus.android.ui.screens.business_profile.BUSINESS_PROFILE_SEEN_KEY
import app.pantopus.android.ui.screens.business_profile.BUSINESS_PROFILE_SOURCE_KEY
import app.pantopus.android.ui.screens.business_profile.BusinessProfileScreen
import app.pantopus.android.ui.screens.business_profile.storefront.StorefrontOpening
import app.pantopus.android.ui.screens.business_profile.storefront.SuggestedOrder
import app.pantopus.android.ui.screens.businesses.BusinessAccessGate
import app.pantopus.android.ui.screens.businesses.BusinessActionRoutes
import app.pantopus.android.ui.screens.businesses.MyBusinessesScreen
import app.pantopus.android.ui.screens.businesses.activity.BusinessActivityLogScreen
import app.pantopus.android.ui.screens.businesses.canOpenInvoices
import app.pantopus.android.ui.screens.businesses.canOpenLegal
import app.pantopus.android.ui.screens.businesses.canOpenMoney
import app.pantopus.android.ui.screens.businesses.canOpenPayments
import app.pantopus.android.ui.screens.businesses.catalog.BUSINESS_CATALOG_BUSINESS_ID_KEY
import app.pantopus.android.ui.screens.businesses.catalog.BusinessCatalogScreen
import app.pantopus.android.ui.screens.businesses.catalog.importer.PosReturnViewModel
import app.pantopus.android.ui.screens.businesses.claim.BusinessClaimScreen
import app.pantopus.android.ui.screens.businesses.claim.BusinessClaimViewModel
import app.pantopus.android.ui.screens.businesses.create_business.CreateBusinessWizardScreen
import app.pantopus.android.ui.screens.businesses.file.BusinessFileScreen
import app.pantopus.android.ui.screens.businesses.inbox.BUSINESS_INBOX_BUSINESS_ID_KEY
import app.pantopus.android.ui.screens.businesses.inbox.BusinessInboxScreen
import app.pantopus.android.ui.screens.businesses.invoices.BusinessInvoicesScreen
import app.pantopus.android.ui.screens.businesses.legal.BusinessLegalScreen
import app.pantopus.android.ui.screens.businesses.localrequests.LocalRequestDoor
import app.pantopus.android.ui.screens.businesses.localrequests.LocalRequestExternalRoutes
import app.pantopus.android.ui.screens.businesses.localrequests.LocalRequestPages
import app.pantopus.android.ui.screens.businesses.localrequests.LocalRequestsRow
import app.pantopus.android.ui.screens.businesses.localrequests.localRequestRoutes
import app.pantopus.android.ui.screens.businesses.locations.BUSINESS_LOCATIONS_BUSINESS_ID_KEY
import app.pantopus.android.ui.screens.businesses.locations.BusinessLocationEditorScreen
import app.pantopus.android.ui.screens.businesses.locations.BusinessLocationsScreen
import app.pantopus.android.ui.screens.businesses.locations.LOCATION_EDITOR_BUSINESS_ID_KEY
import app.pantopus.android.ui.screens.businesses.locations.LOCATION_EDITOR_LOCATION_ID_KEY
import app.pantopus.android.ui.screens.businesses.locations.NEW_LOCATION_ID
import app.pantopus.android.ui.screens.businesses.loyalty.BUSINESS_LOYALTY_ID_KEY
import app.pantopus.android.ui.screens.businesses.loyalty.BusinessLoyaltyScreen
import app.pantopus.android.ui.screens.businesses.mail_offers.CampaignDashboardScreen
import app.pantopus.android.ui.screens.businesses.mail_offers.MailOffersAccess
import app.pantopus.android.ui.screens.businesses.mail_offers.MailOffersScreen
import app.pantopus.android.ui.screens.businesses.mail_offers.MailTotalsScreen
import app.pantopus.android.ui.screens.businesses.mail_offers.ScanCouponSheet
import app.pantopus.android.ui.screens.businesses.mode.BusinessAskViewModel
import app.pantopus.android.ui.screens.businesses.mode.BusinessHeaderAction
import app.pantopus.android.ui.screens.businesses.mode.BusinessHome
import app.pantopus.android.ui.screens.businesses.mode.BusinessHomeRoutes
import app.pantopus.android.ui.screens.businesses.mode.BusinessLinkRow
import app.pantopus.android.ui.screens.businesses.mode.BusinessModeBar
import app.pantopus.android.ui.screens.businesses.mode.BusinessScrollPane
import app.pantopus.android.ui.screens.businesses.mode.BusinessSub
import app.pantopus.android.ui.screens.businesses.mode.BusinessTab
import app.pantopus.android.ui.screens.businesses.mode.BusinessTabLoading
import app.pantopus.android.ui.screens.businesses.mode.BusinessTabScaffold
import app.pantopus.android.ui.screens.businesses.mode.businessTabs
import app.pantopus.android.ui.screens.businesses.mode.catalogTitle
import app.pantopus.android.ui.screens.businesses.mode.landing
import app.pantopus.android.ui.screens.businesses.mode.showsIn
import app.pantopus.android.ui.screens.businesses.mode.subs
import app.pantopus.android.ui.screens.businesses.money.BUSINESS_CUSTOMERS_FILTER_KEY
import app.pantopus.android.ui.screens.businesses.money.BusinessCustomersScreen
import app.pantopus.android.ui.screens.businesses.money.BusinessMoneyScreen
import app.pantopus.android.ui.screens.businesses.money.BusinessPaymentWanted
import app.pantopus.android.ui.screens.businesses.money.BusinessStatementScreen
import app.pantopus.android.ui.screens.businesses.orders.BUSINESS_ORDERS_ID_KEY
import app.pantopus.android.ui.screens.businesses.orders.BUSINESS_ORDERS_ORDER_KEY
import app.pantopus.android.ui.screens.businesses.orders.BusinessOrdersScreen
import app.pantopus.android.ui.screens.businesses.orders.OrderingSettingsRow
import app.pantopus.android.ui.screens.businesses.owner_dashboard.BusinessOwnerScreen
import app.pantopus.android.ui.screens.businesses.owner_dashboard.OwnerSection
import app.pantopus.android.ui.screens.businesses.page_blocks.BusinessPageBlocksScreen
import app.pantopus.android.ui.screens.businesses.page_blocks.PAGE_BLOCKS_BUSINESS_ID_KEY
import app.pantopus.android.ui.screens.businesses.page_blocks.PAGE_BLOCKS_PAGE_ID_KEY
import app.pantopus.android.ui.screens.businesses.page_blocks.PAGE_BLOCKS_PAGE_TITLE_KEY
import app.pantopus.android.ui.screens.businesses.page_editor.EDIT_BUSINESS_PAGE_BUSINESS_ID_KEY
import app.pantopus.android.ui.screens.businesses.page_editor.EditBusinessPageScreen
import app.pantopus.android.ui.screens.businesses.pages.BUSINESS_PAGES_BUSINESS_ID_KEY
import app.pantopus.android.ui.screens.businesses.pages.BusinessPagesScreen
import app.pantopus.android.ui.screens.businesses.payments.BusinessPaymentsScreen
import app.pantopus.android.ui.screens.businesses.quotes.BusinessQuotesListScreen
import app.pantopus.android.ui.screens.businesses.reviews.BusinessReviewsScreen
import app.pantopus.android.ui.screens.businesses.team.BusinessTeamScreen
import app.pantopus.android.ui.screens.businesses.ways.OtherWaysDoors
import app.pantopus.android.ui.screens.businessmap.BusinessMapCustomerRoutes
import app.pantopus.android.ui.screens.businessmap.BusinessMapGateViewModel
import app.pantopus.android.ui.screens.businessmap.BusinessMapOpening
import app.pantopus.android.ui.screens.businessmap.BusinessMapScreen
import app.pantopus.android.ui.screens.calls.initialsOf
import app.pantopus.android.ui.screens.ceremonial_mail.CeremonialMailViewModel
import app.pantopus.android.ui.screens.ceremonial_mail.CeremonialMailWizardScreen
import app.pantopus.android.ui.screens.ceremonial_mail_open.CeremonialMailOpenScreen
import app.pantopus.android.ui.screens.compose.gig.GigChecklistLink
import app.pantopus.android.ui.screens.compose.gig.GigComposeViewModel
import app.pantopus.android.ui.screens.compose.gig.GigComposeWizardScreen
import app.pantopus.android.ui.screens.compose.listing.ListingComposeStep
import app.pantopus.android.ui.screens.compose.listing.ListingComposeWizardScreen
import app.pantopus.android.ui.screens.compose.listing.PrivateHelp
import app.pantopus.android.ui.screens.compose.pulse.PulseComposeDraftFields
import app.pantopus.android.ui.screens.compose.pulse.PulseComposeFlowScreen
import app.pantopus.android.ui.screens.compose.pulse.PulseComposePurpose
import app.pantopus.android.ui.screens.compose.pulse.PulseComposeViewModel
import app.pantopus.android.ui.screens.connections.ConnectionsChatTarget
import app.pantopus.android.ui.screens.connections.ConnectionsScreen
import app.pantopus.android.ui.screens.contentdetail.GigDetailScreen
import app.pantopus.android.ui.screens.contentdetail.GigOpenChatEvent
import app.pantopus.android.ui.screens.contentdetail.GigPersonRoutes
import app.pantopus.android.ui.screens.contentdetail.InvoiceDetailScreen
import app.pantopus.android.ui.screens.contentdetail.InvoiceDetailViewModel
import app.pantopus.android.ui.screens.contentdetail.ListingDetailScreen
import app.pantopus.android.ui.screens.creator_audience.YourAudienceScreen
import app.pantopus.android.ui.screens.creator_inbox.CreatorInboxScreen
import app.pantopus.android.ui.screens.crewday.CrewDayExternalRoutes
import app.pantopus.android.ui.screens.crewday.CrewDayRoutes
import app.pantopus.android.ui.screens.crewday.crew.CrewDayKeptWork
import app.pantopus.android.ui.screens.crewday.crew.CrewDaysTab
import app.pantopus.android.ui.screens.crewday.crewDayRoutes
import app.pantopus.android.ui.screens.crewday.crewDaysTabActions
import app.pantopus.android.ui.screens.crewday.mine.TodayCrewDaysActions
import app.pantopus.android.ui.screens.crewday.openAskForCrewDay
import app.pantopus.android.ui.screens.crewday.openCrewDayBoard
import app.pantopus.android.ui.screens.crewday.openCrewDayInvitation
import app.pantopus.android.ui.screens.crewday.openCrewDayVisit
import app.pantopus.android.ui.screens.discoverbusinesses.DiscoverBusinessesScreen
import app.pantopus.android.ui.screens.discoverbusinesses.DiscoverBusinessesTarget
import app.pantopus.android.ui.screens.discoverbusinesses.OrderBookShopRoutes
import app.pantopus.android.ui.screens.discoverbusinesses.OrderBookShopScreen
import app.pantopus.android.ui.screens.discoverhub.DiscoverHubScreen
import app.pantopus.android.ui.screens.discoverhub.DiscoverHubTarget
import app.pantopus.android.ui.screens.dispatch.CrewDayScreen
import app.pantopus.android.ui.screens.dispatch.CrewDayViewModel
import app.pantopus.android.ui.screens.dispatch.DispatchAskScreen
import app.pantopus.android.ui.screens.dispatch.DispatchAskViewModel
import app.pantopus.android.ui.screens.dispatch.DispatchScreen
import app.pantopus.android.ui.screens.dispatch.DispatchViewModel
import app.pantopus.android.ui.screens.dispatch.goods.ItemScreen
import app.pantopus.android.ui.screens.dispatch.goods.ItemViewModel
import app.pantopus.android.ui.screens.dispatch.goods.SellItemScreen
import app.pantopus.android.ui.screens.dispatch.goods.SellItemViewModel
import app.pantopus.android.ui.screens.dispatch.goods.WantScreen
import app.pantopus.android.ui.screens.dispatch.goods.WantViewModel
import app.pantopus.android.ui.screens.dispatch.help.WaysICanHelpScreen
import app.pantopus.android.ui.screens.explore.ExploreEntity
import app.pantopus.android.ui.screens.explore.ExploreKind
import app.pantopus.android.ui.screens.explore.ExploreMapFocus
import app.pantopus.android.ui.screens.explore.ExploreMapScreen
import app.pantopus.android.ui.screens.feed.FeedScreen
import app.pantopus.android.ui.screens.feed.FeedTopMenu
import app.pantopus.android.ui.screens.feed.beacons.BeaconsFeedScreen
import app.pantopus.android.ui.screens.feed.pulse.PulseAuthorLink
import app.pantopus.android.ui.screens.feed.pulse.PulseIntent
import app.pantopus.android.ui.screens.feed.reinvented.ReinventedPulseActions
import app.pantopus.android.ui.screens.feed.reinvented.ReinventedPulseGateViewModel
import app.pantopus.android.ui.screens.feed.reinvented.ReinventedPulseScreen
import app.pantopus.android.ui.screens.feed.reinvented.window.ReinventedPostLinks
import app.pantopus.android.ui.screens.feed.rememberTouchExplorationEnabled
import app.pantopus.android.ui.screens.following.FollowingScreen
import app.pantopus.android.ui.screens.gigs.GigAdultAskHost
import app.pantopus.android.ui.screens.gigs.GigSearchScreen
import app.pantopus.android.ui.screens.gigs.GigsCategory
import app.pantopus.android.ui.screens.gigs.GigsFeedScreen
import app.pantopus.android.ui.screens.gigs.alerts.rememberTaskAlertsLink
import app.pantopus.android.ui.screens.gigs.alerts.taskAlertsRoute
import app.pantopus.android.ui.screens.gigs.quickpost.PostGigV1Screen
import app.pantopus.android.ui.screens.gigs.quickpost.PostGigV1ViewModel
import app.pantopus.android.ui.screens.gigs.tasks_map.TasksMapScreen
import app.pantopus.android.ui.screens.handshake.PrivacyHandshakeScreen
import app.pantopus.android.ui.screens.homes.HOME_DASHBOARD_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.HomeDashboardScreen
import app.pantopus.android.ui.screens.homes.MyHomesListScreen
import app.pantopus.android.ui.screens.homes.accesscodes.AccessCodesScreen
import app.pantopus.android.ui.screens.homes.accesscodes.EDIT_ACCESS_CODE_CATEGORY_KEY
import app.pantopus.android.ui.screens.homes.accesscodes.EDIT_ACCESS_CODE_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.accesscodes.EDIT_ACCESS_CODE_SECRET_ID_KEY
import app.pantopus.android.ui.screens.homes.accesscodes.EditAccessCodeFormScreen
import app.pantopus.android.ui.screens.homes.accesscodes.search.AccessCodesSearchScreen
import app.pantopus.android.ui.screens.homes.add_home.AddHomeWizardScreen
import app.pantopus.android.ui.screens.homes.bills.ADD_BILL_BILL_ID_KEY
import app.pantopus.android.ui.screens.homes.bills.ADD_BILL_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.bills.AddBillWizardScreen
import app.pantopus.android.ui.screens.homes.bills.BILLS_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.bills.BILL_DETAIL_BILL_ID_KEY
import app.pantopus.android.ui.screens.homes.bills.BILL_DETAIL_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.bills.BillDetailScreen
import app.pantopus.android.ui.screens.homes.bills.BillsListScreen
import app.pantopus.android.ui.screens.homes.calendar.ADD_EVENT_EVENT_ID_KEY
import app.pantopus.android.ui.screens.homes.calendar.ADD_EVENT_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.calendar.ADD_EVENT_PREFILLED_CATEGORY_KEY
import app.pantopus.android.ui.screens.homes.calendar.AddEventCommit
import app.pantopus.android.ui.screens.homes.calendar.AddEventFormScreen
import app.pantopus.android.ui.screens.homes.calendar.EVENT_DETAIL_EVENT_ID_KEY
import app.pantopus.android.ui.screens.homes.calendar.EVENT_DETAIL_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.calendar.EventDetailScreen
import app.pantopus.android.ui.screens.homes.calendar.HOME_CALENDAR_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.calendar.HomeCalendarScreen
import app.pantopus.android.ui.screens.homes.claim_ownership.CLAIM_OWNERSHIP_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.claim_ownership.CLAIM_VERIFICATION_TYPE_KEY
import app.pantopus.android.ui.screens.homes.claim_ownership.ClaimOwnershipWizardScreen
import app.pantopus.android.ui.screens.homes.claim_review.HOME_CLAIM_REVIEW_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.claim_review.HomeClaimReviewScreen
import app.pantopus.android.ui.screens.homes.claims.MyClaimsListScreen
import app.pantopus.android.ui.screens.homes.documents.DOCUMENTS_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.documents.DOCUMENT_DETAIL_DOC_ID_KEY
import app.pantopus.android.ui.screens.homes.documents.DOCUMENT_DETAIL_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.documents.DocumentDetailScreen
import app.pantopus.android.ui.screens.homes.documents.DocumentSearchScreen
import app.pantopus.android.ui.screens.homes.documents.DocumentsScreen
import app.pantopus.android.ui.screens.homes.documents.UPLOAD_DOCUMENT_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.documents.UploadDocumentFormScreen
import app.pantopus.android.ui.screens.homes.emergency.ADD_EMERGENCY_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.emergency.ADD_EMERGENCY_ITEM_ID_KEY
import app.pantopus.android.ui.screens.homes.emergency.AddEmergencyInfoFormScreen
import app.pantopus.android.ui.screens.homes.emergency.EMERGENCY_DETAIL_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.emergency.EMERGENCY_DETAIL_ITEM_ID_KEY
import app.pantopus.android.ui.screens.homes.emergency.EMERGENCY_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.emergency.EmergencyInfoDetailScreen
import app.pantopus.android.ui.screens.homes.emergency.EmergencyInfoScreen
import app.pantopus.android.ui.screens.homes.find_home.FindHomeScreen
import app.pantopus.android.ui.screens.homes.guests.ADD_GUEST_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.guests.AddGuestFormScreen
import app.pantopus.android.ui.screens.homes.guests.GUEST_PASSES_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.guests.GuestPassesListScreen
import app.pantopus.android.ui.screens.homes.invite_owner.INVITE_OWNER_CURRENT_EMAIL_KEY
import app.pantopus.android.ui.screens.homes.invite_owner.INVITE_OWNER_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.invite_owner.InviteOwnerFormScreen
import app.pantopus.android.ui.screens.homes.issues.HOME_ISSUES_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.issues.HomeIssuesListScreen
import app.pantopus.android.ui.screens.homes.maintenance.LOG_MAINTENANCE_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.maintenance.LOG_MAINTENANCE_TASK_ID_KEY
import app.pantopus.android.ui.screens.homes.maintenance.LogMaintenanceFormScreen
import app.pantopus.android.ui.screens.homes.maintenance.MAINTENANCE_DETAIL_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.maintenance.MAINTENANCE_DETAIL_TASK_ID_KEY
import app.pantopus.android.ui.screens.homes.maintenance.MAINTENANCE_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.maintenance.MaintenanceDetailScreen
import app.pantopus.android.ui.screens.homes.maintenance.MaintenanceListScreen
import app.pantopus.android.ui.screens.homes.members.MEMBERS_LIST_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.members.MEMBERS_LIST_TAB_KEY
import app.pantopus.android.ui.screens.homes.members.MembersListScreen
import app.pantopus.android.ui.screens.homes.members.MembersTab
import app.pantopus.android.ui.screens.homes.owner_notice.OWNER_NOTICE_CLAIM_ID_KEY
import app.pantopus.android.ui.screens.homes.owner_notice.OWNER_NOTICE_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.owner_notice.OwnerNoticeScreen
import app.pantopus.android.ui.screens.homes.owners.OWNERS_LIST_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.owners.OwnersListScreen
import app.pantopus.android.ui.screens.homes.owners.transfer.TRANSFER_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.owners.transfer.TransferOwnershipScreen
import app.pantopus.android.ui.screens.homes.packages.LOG_PACKAGE_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.packages.LogPackageScreen
import app.pantopus.android.ui.screens.homes.packages.PACKAGES_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.packages.PACKAGE_DETAIL_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.packages.PACKAGE_DETAIL_PACKAGE_ID_KEY
import app.pantopus.android.ui.screens.homes.packages.PackageDetailScreen
import app.pantopus.android.ui.screens.homes.packages.PackagesListScreen
import app.pantopus.android.ui.screens.homes.pets.PETS_LIST_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.pets.PetsListScreen
import app.pantopus.android.ui.screens.homes.polls.POLLS_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.polls.POLL_DETAIL_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.polls.POLL_DETAIL_POLL_ID_KEY
import app.pantopus.android.ui.screens.homes.polls.PollDetailScreen
import app.pantopus.android.ui.screens.homes.polls.PollsListScreen
import app.pantopus.android.ui.screens.homes.polls.START_POLL_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.polls.StartPollFormScreen
import app.pantopus.android.ui.screens.homes.postal.HomePostalNavigation
import app.pantopus.android.ui.screens.homes.postal.HomePostalScreen
import app.pantopus.android.ui.screens.homes.postal.POSTCARD_VERIFICATION_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.postal.ScannedPostcardCode
import app.pantopus.android.ui.screens.homes.property_correction.PROPERTY_CORRECTION_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.property_correction.PropertyCorrectionScreen
import app.pantopus.android.ui.screens.homes.property_details.PropertyDetailsScreen
import app.pantopus.android.ui.screens.homes.record.HomeRecordScreen
import app.pantopus.android.ui.screens.homes.record.HomeRecordViewModel
import app.pantopus.android.ui.screens.homes.residency.HOME_RESIDENCY_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.residency.HomeResidencyNavigation
import app.pantopus.android.ui.screens.homes.residency.HomeResidencyProgressScreen
import app.pantopus.android.ui.screens.homes.settings.HOME_SETTINGS_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.settings.HomeSettingsRoute
import app.pantopus.android.ui.screens.homes.settings.HomeSettingsScreen
import app.pantopus.android.ui.screens.homes.settings.cancel_claim.CANCEL_CLAIM_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.settings.cancel_claim.CancelClaimScreen
import app.pantopus.android.ui.screens.homes.settings.leave_home.LEAVE_HOME_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.settings.leave_home.LeaveHomeScreen
import app.pantopus.android.ui.screens.homes.settings.notifications.HomeNotificationsScreen
import app.pantopus.android.ui.screens.homes.settings.ownership_security.HOME_OWNERSHIP_SECURITY_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.settings.ownership_security.HomeOwnershipSecurityScreen
import app.pantopus.android.ui.screens.homes.settings.photos.HomePhotosScreen
import app.pantopus.android.ui.screens.homes.settings.security.HOME_SECURITY_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.settings.security.HomeSecurityScreen
import app.pantopus.android.ui.screens.homes.settings.trusted_neighbors.TrustedNeighborsScreen
import app.pantopus.android.ui.screens.homes.tasks.ADD_HOUSEHOLD_TASK_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.tasks.ADD_HOUSEHOLD_TASK_TASK_ID_KEY
import app.pantopus.android.ui.screens.homes.tasks.AddHouseholdTaskFormScreen
import app.pantopus.android.ui.screens.homes.tasks.HOUSEHOLD_TASKS_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.tasks.HouseholdTaskDetailScreen
import app.pantopus.android.ui.screens.homes.tasks.HouseholdTasksListScreen
import app.pantopus.android.ui.screens.homes.verify_landlord.VERIFY_LANDLORD_HOME_ID_KEY
import app.pantopus.android.ui.screens.homes.verify_landlord.VerifyLandlordWizardScreen
import app.pantopus.android.ui.screens.hub.today.TodayDetailScreen
import app.pantopus.android.ui.screens.identity_center.IdentityCenterScreen
import app.pantopus.android.ui.screens.identity_center.IdentityKind
import app.pantopus.android.ui.screens.identity_center.view_as.ViewAsScreen
import app.pantopus.android.ui.screens.inbox.InboxScreen
import app.pantopus.android.ui.screens.inbox.chat.ConversationIdentityChip
import app.pantopus.android.ui.screens.inbox.chat.ConversationRowContent
import app.pantopus.android.ui.screens.inbox.chat.ConversationRowVariant
import app.pantopus.android.ui.screens.inbox.conversation.AssistantLinkViewModel
import app.pantopus.android.ui.screens.inbox.conversation.ChatAIDraftCard
import app.pantopus.android.ui.screens.inbox.conversation.ChatConversationChrome
import app.pantopus.android.ui.screens.inbox.conversation.ChatConversationHost
import app.pantopus.android.ui.screens.inbox.conversation.ChatConversationMode
import app.pantopus.android.ui.screens.inbox.conversation.ChatCounterparty
import app.pantopus.android.ui.screens.inbox.conversation.ChatCreatorThreadChrome
import app.pantopus.android.ui.screens.inbox.conversation.ChatCreatorThreadContext
import app.pantopus.android.ui.screens.inbox.conversation.ChatInitialTopic
import app.pantopus.android.ui.screens.inbox.conversation.ChatThreadMode
import app.pantopus.android.ui.screens.inbox.conversation.DeepLinkChatResolverViewModel
import app.pantopus.android.ui.screens.inbox.group.NewGroupScreen
import app.pantopus.android.ui.screens.inbox.newmessage.NewMessageScreen
import app.pantopus.android.ui.screens.inbox.search.ChatSearchResult
import app.pantopus.android.ui.screens.inbox.search.ChatSearchResultKind
import app.pantopus.android.ui.screens.inbox.search.ChatSearchScreen
import app.pantopus.android.ui.screens.insights.InsightsScreen
import app.pantopus.android.ui.screens.insights.InsightsViewModel
import app.pantopus.android.ui.screens.insights.OwnInsights
import app.pantopus.android.ui.screens.insights.WalletMoneySummary
import app.pantopus.android.ui.screens.listing_offers.ListingOffersScreen
import app.pantopus.android.ui.screens.listing_offers.ListingOffersViewModel
import app.pantopus.android.ui.screens.listings.MyListingsScreen
import app.pantopus.android.ui.screens.mailbox.cards.CardJoinedForOnScreen
import app.pantopus.android.ui.screens.mailbox.cards.ChristmasCardDoorsViewModel
import app.pantopus.android.ui.screens.mailbox.cards.ChristmasMenuRow
import app.pantopus.android.ui.screens.mailbox.cards.ChristmasMenuRowHidden
import app.pantopus.android.ui.screens.mailbox.cards.ChristmasToday
import app.pantopus.android.ui.screens.mailbox.cards.SEND_CARD_SAME_PICTURE_KEY
import app.pantopus.android.ui.screens.mailbox.cards.SendCardScreen
import app.pantopus.android.ui.screens.mailbox.cards.SendCardViewModel
import app.pantopus.android.ui.screens.mailbox.cards.THANK_YOU_SHELF
import app.pantopus.android.ui.screens.mailbox.cards.WaitingCardLandingViewModel
import app.pantopus.android.ui.screens.mailbox.cards.isChristmasMailSeason
import app.pantopus.android.ui.screens.mailbox.cards.sheet.CARDS_MADE_SLUG
import app.pantopus.android.ui.screens.mailbox.cards.sheet.CardGoing
import app.pantopus.android.ui.screens.mailbox.cards.sheet.CardGoings
import app.pantopus.android.ui.screens.mailbox.cards.sheet.CardPageScreen
import app.pantopus.android.ui.screens.mailbox.cards.sheet.CardPageViewModel
import app.pantopus.android.ui.screens.mailbox.cards.sheet.CardSheetScreen
import app.pantopus.android.ui.screens.mailbox.cards.thankYouUntil
import app.pantopus.android.ui.screens.mailbox.community.CommunityMailScreen
import app.pantopus.android.ui.screens.mailbox.disambiguate.DISAMBIGUATE_MAIL_ID_KEY
import app.pantopus.android.ui.screens.mailbox.disambiguate.DisambiguateMailFormScreen
import app.pantopus.android.ui.screens.mailbox.earn.EarnScreen
import app.pantopus.android.ui.screens.mailbox.home_records.HomeRecordsScreen
import app.pantopus.android.ui.screens.mailbox.item_detail.MAILBOX_ITEM_DETAIL_MAIL_ID_KEY
import app.pantopus.android.ui.screens.mailbox.local_offers.LocalOfferRoutes
import app.pantopus.android.ui.screens.mailbox.local_offers.LocalOfferScreen
import app.pantopus.android.ui.screens.mailbox.local_offers.MailOffersRoutes
import app.pantopus.android.ui.screens.mailbox.local_offers.SavingsScreen
import app.pantopus.android.ui.screens.mailbox.mail_day.MAIL_DAY_VARIANT_KEY
import app.pantopus.android.ui.screens.mailbox.mail_day.MailDayScreen
import app.pantopus.android.ui.screens.mailbox.mail_detail.MailDetailScreen
import app.pantopus.android.ui.screens.mailbox.mail_party.MailPartyScreen
import app.pantopus.android.ui.screens.mailbox.mail_sent.MAIL_SENT_CARD_ID_KEY
import app.pantopus.android.ui.screens.mailbox.mail_sent.MailSentCardScreen
import app.pantopus.android.ui.screens.mailbox.mail_task.MAIL_TASK_LIST_MAIL_ID_KEY
import app.pantopus.android.ui.screens.mailbox.mail_task.MAIL_TASK_LIST_NONE
import app.pantopus.android.ui.screens.mailbox.mail_task.MAIL_TASK_LIST_SENDER_KEY
import app.pantopus.android.ui.screens.mailbox.mail_task.MAIL_TASK_LIST_SUBJECT_KEY
import app.pantopus.android.ui.screens.mailbox.mail_task.MailTaskListScreen
import app.pantopus.android.ui.screens.mailbox.mail_task.MailTaskScreen
import app.pantopus.android.ui.screens.mailbox.mailbox_map.MailboxMapScreen
import app.pantopus.android.ui.screens.mailbox.mailbox_root.MailboxRootScreen
import app.pantopus.android.ui.screens.mailbox.package_gig.PACKAGE_GIG_AVAILABLE
import app.pantopus.android.ui.screens.mailbox.package_gig.PACKAGE_GIG_MAIL_ID_KEY
import app.pantopus.android.ui.screens.mailbox.package_gig.PACKAGE_GIG_MAIL_ID_NONE
import app.pantopus.android.ui.screens.mailbox.package_gig.PACKAGE_GIG_MODE_KEY
import app.pantopus.android.ui.screens.mailbox.package_gig.PACKAGE_GIG_MODE_POST
import app.pantopus.android.ui.screens.mailbox.package_gig.PACKAGE_GIG_MODE_PRE
import app.pantopus.android.ui.screens.mailbox.package_gig.PackageGigScreen
import app.pantopus.android.ui.screens.mailbox.routing_queue.MailRoutingQueueScreen
import app.pantopus.android.ui.screens.mailbox.search.MailboxSearchScreen
import app.pantopus.android.ui.screens.mailbox.stamps.StampsScreen
import app.pantopus.android.ui.screens.mailbox.translation.MailTranslationScreen
import app.pantopus.android.ui.screens.mailbox.unboxing.UNBOXING_MAIL_ID_KEY
import app.pantopus.android.ui.screens.mailbox.unboxing.UNBOXING_MAIL_ID_NONE
import app.pantopus.android.ui.screens.mailbox.unboxing.UnboxingScreen
import app.pantopus.android.ui.screens.mailbox.vacation.VacationHoldScreen
import app.pantopus.android.ui.screens.mailbox.vault.VaultListScreen
import app.pantopus.android.ui.screens.marketplace.ItemSearchRoute
import app.pantopus.android.ui.screens.marketplace.MarketplaceScreen
import app.pantopus.android.ui.screens.membership.MembershipDetailScreen
import app.pantopus.android.ui.screens.moments.MomentOpenHolder
import app.pantopus.android.ui.screens.moments.MomentRingsEntry
import app.pantopus.android.ui.screens.moments.MomentRingsHolder
import app.pantopus.android.ui.screens.moments.MomentsExternalRoutes
import app.pantopus.android.ui.screens.moments.MomentsGateViewModel
import app.pantopus.android.ui.screens.moments.MomentsRoutes
import app.pantopus.android.ui.screens.moments.map.MomentsMapActions
import app.pantopus.android.ui.screens.moments.map.MomentsMapScreen
import app.pantopus.android.ui.screens.moments.momentsRoutes
import app.pantopus.android.ui.screens.my_bids.MyBidsScreen
import app.pantopus.android.ui.screens.my_posts.MyPostsScreen
import app.pantopus.android.ui.screens.my_tasks.MyTasksScreen
import app.pantopus.android.ui.screens.nearby.NEIGHBORHOOD_INVITE_MESSAGE
import app.pantopus.android.ui.screens.nearby.NearbyViewModel
import app.pantopus.android.ui.screens.nearby.VerifiedHomesNearbyScreen
import app.pantopus.android.ui.screens.nearby.pulseQuietStateCard
import app.pantopus.android.ui.screens.notifications.NotificationsScreen
import app.pantopus.android.ui.screens.offers.OffersScreen
import app.pantopus.android.ui.screens.orders.ActivityHubRoutes
import app.pantopus.android.ui.screens.orders.ActivityHubScreen
import app.pantopus.android.ui.screens.orders.ActivitySegment
import app.pantopus.android.ui.screens.orders.MyOrdersScreen
import app.pantopus.android.ui.screens.orders.ORDER_TRACKER_ID_KEY
import app.pantopus.android.ui.screens.orders.OrderTrackerScreen
import app.pantopus.android.ui.screens.pay.ClaimReceiptScreen
import app.pantopus.android.ui.screens.pay.PayCheckoutScreen
import app.pantopus.android.ui.screens.pay.PayRoutes
import app.pantopus.android.ui.screens.persona_dm.FanInboxScreen
import app.pantopus.android.ui.screens.persona_dm.PersonaDmThreadScreen
import app.pantopus.android.ui.screens.place.HomeLanding
import app.pantopus.android.ui.screens.place.HomeTabHostViewModel
import app.pantopus.android.ui.screens.place.HubVerificationTarget
import app.pantopus.android.ui.screens.place.LocalSetPickupDay
import app.pantopus.android.ui.screens.place.PLACE_DASHBOARD_HOME_ID_KEY
import app.pantopus.android.ui.screens.place.PlaceDashboardScreen
import app.pantopus.android.ui.screens.place.PlaceDashboardSkeleton
import app.pantopus.android.ui.screens.place.PlaceDetailGroup
import app.pantopus.android.ui.screens.place.PlaceHomeShortcut
import app.pantopus.android.ui.screens.place.PlaceRootBar
import app.pantopus.android.ui.screens.place.PlaceRootViewed
import app.pantopus.android.ui.screens.place.SavedPlaceRootScreen
import app.pantopus.android.ui.screens.place.detail.PLACE_DETAIL_HOME_ID_KEY
import app.pantopus.android.ui.screens.place.detail.PLACE_DETAIL_SAVED_ID_KEY
import app.pantopus.android.ui.screens.place.detail.PLACE_DETAIL_SLUG_KEY
import app.pantopus.android.ui.screens.place.detail.PickupJourney
import app.pantopus.android.ui.screens.place.detail.PlaceDetailScreen
import app.pantopus.android.ui.screens.place.detail.SkySharePantopus
import app.pantopus.android.ui.screens.place.detail.skyShareFile
import app.pantopus.android.ui.screens.place.launch.PendingPlaceScreen
import app.pantopus.android.ui.screens.place.launch.PlaceLaunchEmbedding
import app.pantopus.android.ui.screens.place.launch.PlaceLaunchScreen
import app.pantopus.android.ui.screens.place.messaging.NEIGHBOR_COMPOSE_ADDRESS_KEY
import app.pantopus.android.ui.screens.place.messaging.NEIGHBOR_COMPOSE_HOME_ID_KEY
import app.pantopus.android.ui.screens.place.messaging.NEIGHBOR_MESSAGE_ID_KEY
import app.pantopus.android.ui.screens.place.messaging.NeighborMessageComposeScreen
import app.pantopus.android.ui.screens.place.messaging.NeighborMessageInboxScreen
import app.pantopus.android.ui.screens.place.messaging.NeighborMessageReceivedScreen
import app.pantopus.android.ui.screens.place.privacy.PRIVACY_MIRROR_HOME_ID_KEY
import app.pantopus.android.ui.screens.place.privacy.PlacePrivacyMirrorScreen
import app.pantopus.android.ui.screens.place.pulse.PLACE_PULSE_HOME_ID_KEY
import app.pantopus.android.ui.screens.place.pulse.PlacePulseScreen
import app.pantopus.android.ui.screens.place.taxappeal.TaxAppealRoutes
import app.pantopus.android.ui.screens.place.taxappeal.TaxAppealScreen
import app.pantopus.android.ui.screens.place.taxappeal.TaxAppealViewModel
import app.pantopus.android.ui.screens.place.today.TodayQuickActions
import app.pantopus.android.ui.screens.place.today.TodayTabScreen
import app.pantopus.android.ui.screens.place.today.TodayTabViewModel
import app.pantopus.android.ui.screens.place.today.magazine.AroundYouLinkResolverViewModel
import app.pantopus.android.ui.screens.place.today.magazine.STORY_READER_KEY
import app.pantopus.android.ui.screens.place.today.magazine.reader.StoryReaderPane
import app.pantopus.android.ui.screens.place.today.magazine.reader.StoryReaderScreen
import app.pantopus.android.ui.screens.place.today.showsSwitch
import app.pantopus.android.ui.screens.place.today.windowFitsStorySplit
import app.pantopus.android.ui.screens.place.verify.BillVerifiedScreen
import app.pantopus.android.ui.screens.place.verify.HomeSaleQuestion
import app.pantopus.android.ui.screens.place.verify.IdCheckScreen
import app.pantopus.android.ui.screens.place.verify.LocationCheckScreen
import app.pantopus.android.ui.screens.place.verify.NightReadingEffect
import app.pantopus.android.ui.screens.place.verify.PLACE_VERIFY_ADDRESS_KEY
import app.pantopus.android.ui.screens.place.verify.PLACE_VERIFY_HOME_ID_KEY
import app.pantopus.android.ui.screens.place.verify.PLACE_VERIFY_METHOD_KEY
import app.pantopus.android.ui.screens.place.verify.PhoneCheckScreen
import app.pantopus.android.ui.screens.place.verify.PlaceVerifyMethod
import app.pantopus.android.ui.screens.place.verify.PrivateAddressScreen
import app.pantopus.android.ui.screens.plans.FirstPlanViewModel
import app.pantopus.android.ui.screens.plans.PlansExternalRoutes
import app.pantopus.android.ui.screens.plans.PlansGateViewModel
import app.pantopus.android.ui.screens.plans.PlansRoutes
import app.pantopus.android.ui.screens.plans.map.PLANS_INVITE_MESSAGE
import app.pantopus.android.ui.screens.plans.map.PlansMapActions
import app.pantopus.android.ui.screens.plans.map.PlansMapScreen
import app.pantopus.android.ui.screens.plans.plansRoutes
import app.pantopus.android.ui.screens.plans.today.PlansTodayActions
import app.pantopus.android.ui.screens.posts.PULSE_POST_DETAIL_ID_KEY
import app.pantopus.android.ui.screens.posts.PULSE_POST_REPLY_KEY
import app.pantopus.android.ui.screens.posts.PulsePostDetailScreen
import app.pantopus.android.ui.screens.profile.EditProfileScreen
import app.pantopus.android.ui.screens.profile.NamePromptViewModel
import app.pantopus.android.ui.screens.profile.OwnerNavigation
import app.pantopus.android.ui.screens.profile.PUBLIC_PROFILE_TAB_KEY
import app.pantopus.android.ui.screens.profile.PUBLIC_PROFILE_USER_ID_KEY
import app.pantopus.android.ui.screens.profile.PublicProfileScreen
import app.pantopus.android.ui.screens.profile.professional.ProfessionalProfileScreen
import app.pantopus.android.ui.screens.profile.sources.ProfileMarksHolder
import app.pantopus.android.ui.screens.profile.sources.rememberProfileMarksEntry
import app.pantopus.android.ui.screens.review_claims.ReviewClaimDetailScreen
import app.pantopus.android.ui.screens.review_claims.ReviewClaimsScreen
import app.pantopus.android.ui.screens.saved.SavedScreen
import app.pantopus.android.ui.screens.saved.SavedViewModel
import app.pantopus.android.ui.screens.saved_places.SavedPlacesScreen
import app.pantopus.android.ui.screens.scheduling._shared.BookedBusiness
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
import app.pantopus.android.ui.screens.scheduling.automations.MessageTemplateEditorScreen
import app.pantopus.android.ui.screens.scheduling.automations.RemindersQuickSetupScreen
import app.pantopus.android.ui.screens.scheduling.automations.TemplateLibraryScreen
import app.pantopus.android.ui.screens.scheduling.automations.WorkflowEditorScreen
import app.pantopus.android.ui.screens.scheduling.automations.WorkflowsListScreen
import app.pantopus.android.ui.screens.scheduling.availability.AvailabilityListScreen
import app.pantopus.android.ui.screens.scheduling.availability.BlockOffTimeScreen
import app.pantopus.android.ui.screens.scheduling.availability.BookingLimitsScreen
import app.pantopus.android.ui.screens.scheduling.availability.DateOverridesScreen
import app.pantopus.android.ui.screens.scheduling.availability.WeeklyHoursEditorScreen
import app.pantopus.android.ui.screens.scheduling.bookingpage.BookingPageManageScreen
import app.pantopus.android.ui.screens.scheduling.bookingpage.OneOffLinkGeneratorScreen
import app.pantopus.android.ui.screens.scheduling.bookingpage.PublicPagePreviewScreen
import app.pantopus.android.ui.screens.scheduling.bookings.BookingDetailScreen
import app.pantopus.android.ui.screens.scheduling.bookings.BookingsInboxScreen
import app.pantopus.android.ui.screens.scheduling.bookings.MyDayScreen
import app.pantopus.android.ui.screens.scheduling.bookings.MyDayVisitScreen
import app.pantopus.android.ui.screens.scheduling.bookings.line.walkInLineRoute
import app.pantopus.android.ui.screens.scheduling.bookings.moveday.moveDayRoute
import app.pantopus.android.ui.screens.scheduling.bookings_extra.BookingSearchFilterScreen
import app.pantopus.android.ui.screens.scheduling.bookings_extra.GroupRosterScreen
import app.pantopus.android.ui.screens.scheduling.bookings_extra.ManualBookingScreen
import app.pantopus.android.ui.screens.scheduling.bookings_extra.PostMeetingFollowupScreen
import app.pantopus.android.ui.screens.scheduling.bookings_extra.WaitlistScreen
import app.pantopus.android.ui.screens.scheduling.business.BusinessResourcesScreen
import app.pantopus.android.ui.screens.scheduling.business.BusinessSchedulingSettingsScreen
import app.pantopus.android.ui.screens.scheduling.business.CollectiveEventSetupScreen
import app.pantopus.android.ui.screens.scheduling.business.MemberWorkingHoursScreen
import app.pantopus.android.ui.screens.scheduling.business.TeamBookingAvailabilityScreen
import app.pantopus.android.ui.screens.scheduling.eventtypes.ConnectedCalendarsScreen
import app.pantopus.android.ui.screens.scheduling.eventtypes.EventTypeEditorScreen
import app.pantopus.android.ui.screens.scheduling.eventtypes.EventTypeListScreen
import app.pantopus.android.ui.screens.scheduling.eventtypes.IntakeQuestionsEditorScreen
import app.pantopus.android.ui.screens.scheduling.findatime.FindATimeSetupScreen
import app.pantopus.android.ui.screens.scheduling.findatime.MemberPollResponseScreen
import app.pantopus.android.ui.screens.scheduling.findatime.SuggestedSlotsScreen
import app.pantopus.android.ui.screens.scheduling.findatime.WhosFreeScreen
import app.pantopus.android.ui.screens.scheduling.home.HouseholdAvailabilityScreen
import app.pantopus.android.ui.screens.scheduling.home.PermissionGatedSchedulerScreen
import app.pantopus.android.ui.screens.scheduling.hub.SchedulingHubScreen
import app.pantopus.android.ui.screens.scheduling.insights.EventTypePerformanceScreen
import app.pantopus.android.ui.screens.scheduling.insights.InsightsDashboardScreen
import app.pantopus.android.ui.screens.scheduling.insights.NoShowReportScreen
import app.pantopus.android.ui.screens.scheduling.insights.TeamPerformanceScreen
import app.pantopus.android.ui.screens.scheduling.invitee.confirm.HeldBookingHost
import app.pantopus.android.ui.screens.scheduling.invitee.confirm.ManageBookingScreen
import app.pantopus.android.ui.screens.scheduling.invitee.customer.RecurringSetupScreen
import app.pantopus.android.ui.screens.scheduling.invitee.discovery.BookerLandingScreen
import app.pantopus.android.ui.screens.scheduling.invitee.edge.OpenInAppInterstitialScreen
import app.pantopus.android.ui.screens.scheduling.invoices.InvoicesListScreen
import app.pantopus.android.ui.screens.scheduling.packages.BuyPackageScreen
import app.pantopus.android.ui.screens.scheduling.packages.MyPackagesScreen
import app.pantopus.android.ui.screens.scheduling.packages.PackageEditorScreen
import app.pantopus.android.ui.screens.scheduling.payments.CancellationRefundPolicyScreen
import app.pantopus.android.ui.screens.scheduling.polish.NotificationPermissionPromptScreen
import app.pantopus.android.ui.screens.scheduling.resources.BookResourceScreen
import app.pantopus.android.ui.screens.scheduling.resources.ResourceDetailScreen
import app.pantopus.android.ui.screens.scheduling.resources.ResourceEditorScreen
import app.pantopus.android.ui.screens.scheduling.resources.ResourceListScreen
import app.pantopus.android.ui.screens.scheduling.settings.NotificationPrefsScreen
import app.pantopus.android.ui.screens.scheduling.settings.SchedulingSettingsRootScreen
import app.pantopus.android.ui.screens.scheduling.setup.FirstRunWizardScreen
import app.pantopus.android.ui.screens.scheduling.setup.OnboardingHomeBusinessScreen
import app.pantopus.android.ui.screens.scheduling.visits.VisitDetailScreen
import app.pantopus.android.ui.screens.scheduling.visits.VisitSetupScreen
import app.pantopus.android.ui.screens.settings.BriefingNotice
import app.pantopus.android.ui.screens.settings.BriefingNoticeViewModel
import app.pantopus.android.ui.screens.settings.NotificationSettingsScreen
import app.pantopus.android.ui.screens.settings.PrivacyLink
import app.pantopus.android.ui.screens.settings.PrivacySettingsScreen
import app.pantopus.android.ui.screens.settings.SettingsIndexScreen
import app.pantopus.android.ui.screens.settings.SettingsRoute
import app.pantopus.android.ui.screens.settings.SuggestionsNotice
import app.pantopus.android.ui.screens.settings.SuggestionsWaitForOk
import app.pantopus.android.ui.screens.settings.about.AboutScreen
import app.pantopus.android.ui.screens.settings.blocks.BlockedUsersScreen
import app.pantopus.android.ui.screens.settings.data_export.DataExportScreen
import app.pantopus.android.ui.screens.settings.help.FEEDBACK_ABOUT_KEY
import app.pantopus.android.ui.screens.settings.help.HelpCenterScreen
import app.pantopus.android.ui.screens.settings.help.SendFeedbackScreen
import app.pantopus.android.ui.screens.settings.knownbusinesses.BusinessesThatKnowMeScreen
import app.pantopus.android.ui.screens.settings.legal.LegalContentScreen
import app.pantopus.android.ui.screens.settings.legal.LegalDocument
import app.pantopus.android.ui.screens.settings.legal.LegalEmptyState
import app.pantopus.android.ui.screens.settings.legal.LegalIndexScreen
import app.pantopus.android.ui.screens.settings.memory.MemorySettingsScreen
import app.pantopus.android.ui.screens.settings.password.PasswordChangeScreen
import app.pantopus.android.ui.screens.settings.payments.PaymentsScreen
import app.pantopus.android.ui.screens.settings.security.DevicesScreen
import app.pantopus.android.ui.screens.settings.storage.StorageDataScreen
import app.pantopus.android.ui.screens.settings.verification.VerificationCenterScreen
import app.pantopus.android.ui.screens.status.StatusWaitingContent
import app.pantopus.android.ui.screens.status.StatusWaitingScreen
import app.pantopus.android.ui.screens.status.waiting_room.WaitingRoomNav
import app.pantopus.android.ui.screens.status.waiting_room.WaitingRoomRoute
import app.pantopus.android.ui.screens.support_trains.SupportTrainsScreen
import app.pantopus.android.ui.screens.support_trains.detail.SupportTrainDetailActions
import app.pantopus.android.ui.screens.support_trains.detail.SupportTrainDetailScreen
import app.pantopus.android.ui.screens.support_trains.edit_signup.EditSignupFormScreen
import app.pantopus.android.ui.screens.support_trains.manage.ManageTrainScreen
import app.pantopus.android.ui.screens.support_trains.search.SupportTrainsSearchScreen
import app.pantopus.android.ui.screens.support_trains.start_train.StartSupportTrainWizardScreen
import app.pantopus.android.ui.screens.token_accept.TokenAcceptScreen
import app.pantopus.android.ui.screens.universal_search.GoToRoutes
import app.pantopus.android.ui.screens.universal_search.UniversalSearchDestination
import app.pantopus.android.ui.screens.universal_search.UniversalSearchScreen
import app.pantopus.android.ui.screens.wallet.PayWalletActionRoutes
import app.pantopus.android.ui.screens.wallet.PayWalletActions
import app.pantopus.android.ui.screens.wallet.PayWalletLinks
import app.pantopus.android.ui.screens.wallet.ReceivedInvoicesScreen
import app.pantopus.android.ui.screens.wallet.WalletActivityListScreen
import app.pantopus.android.ui.screens.wallet.WalletScreen
import app.pantopus.android.ui.screens.wallet.personmoney.PersonMoneyMode
import app.pantopus.android.ui.screens.wallet.scheduling.PaymentsSetupScreen
import app.pantopus.android.ui.screens.wallet.scheduling.PayoutsEarningsScreen
import app.pantopus.android.ui.screens.you.YouScreen
import app.pantopus.android.ui.screens.you.YouViewModel
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import app.pantopus.android.ui.screens.scheduling.invoices.InvoiceDetailScreen as SchedulingInvoiceDetailScreen
import app.pantopus.android.ui.screens.scheduling.packages.PackagesListScreen as SchedulingPackagesListScreen

/** For [TakenCarePages]: What Pantopus remembers, and Ask Pantopus about today, at the addresses below. */
internal fun settingsMemoryRoute(): String = ChildRoutes.SETTINGS_MEMORY

internal fun askAboutTodayRoute(): String = ChildRoutes.askPantopus(AIScreenContext.today(null))

/** The same with the keyboard up, and in its box the words an idea handed over, if any. */
internal fun askInOwnWordsRoute(): String =
    ChildRoutes.assistantThread(null, null, context = AIScreenContext.today(null), opening = "handed:words")

/** The address of what [to] opens, for a link that opens over the page it was tapped on (null: the router's own way). */
internal fun takenCareLinkRoute(to: DeepLinkRouter.Destination): String? =
    when (to) {
        is DeepLinkRouter.Destination.Assistant ->
            ChildRoutes.assistantThread(
                to.nudgeId,
                to.conversationId,
            ).takeIf { to.starter == null && to.compose == null && to.surface == null }
        is DeepLinkRouter.Destination.Post -> ChildRoutes.pulsePost(to.id)
        is DeepLinkRouter.Destination.Gig -> ChildRoutes.gigDetail(to.id).takeIf { DealSwitches.isScopeOn && to.id != "new" }
        DeepLinkRouter.Destination.NotificationSettings -> ChildRoutes.SETTINGS_NOTIFICATIONS
        DeepLinkRouter.Destination.VacationHold -> ChildRoutes.MAILBOX_VACATION_AWAY
        else -> null
    }

/** An incomplete named opening must never turn into a request for anyone available. */
private fun DeepLinkRouter.Destination.BookPage.bookingRoute(): String? {
    val host = openingHost ?: return SchedulingRoutes.publicBooking(slug, service, slot, minutes, preferredDay = preferredDay)
    val serviceSlug = service
    val start = slot
    val length = minutes
    if (serviceSlug == null || start == null || length == null) return null
    return SchedulingRoutes.namedOpening(slug, serviceSlug, start, length, host)
}

/** A task's own page, for the deal agent's pages that lead back to it. */
internal fun gigDetailPattern(): String = ChildRoutes.GIG_DETAIL

internal fun gigDetailRoute(gigId: String): String = ChildRoutes.gigDetail(gigId)

private val localRequestExternalRoutes =
    LocalRequestExternalRoutes(
        task = ChildRoutes::gigDetail,
        payouts = ChildRoutes::businessPaymentsOwner,
        door = { businessId, door ->
            when (door) {
                LocalRequestDoor.Page -> ChildRoutes.editBusinessPage(businessId)
                LocalRequestDoor.Places -> ChildRoutes.businessLocations(businessId)
                LocalRequestDoor.Catalog -> ChildRoutes.businessCatalog(businessId)
                LocalRequestDoor.Record -> ChildRoutes.businessFile(businessId)
            }
        },
    )

internal fun publicProfileRoute(userId: String): String = ChildRoutes.publicProfile(userId)

internal fun settingsPaymentsRoute(): String = ChildRoutes.SETTINGS_PAYMENTS

internal fun editTaskRoute(gigId: String): String = ChildRoutes.editGig(gigId)

/** The short form for a new public task. */
internal fun newTaskRoute(category: String): String = ChildRoutes.quickPostGig(category)

/** [comesBack]: once the home is added, to the page it was opened from, instead of to the home. */
internal fun addHomeRoute(comesBack: Boolean = false): String =
    if (comesBack) "${ChildRoutes.ADD_HOME}?${ChildRoutes.COMES_BACK}=true" else ChildRoutes.ADD_HOME

/** Where a document about a home stands that is being looked at. */
internal fun homeStatusRoute(homeId: String): String = ChildRoutes.waitingRoom(homeId)

internal fun editProfileRoute(): String = ChildRoutes.EDIT_PROFILE

internal fun listingDetailPattern(): String = ChildRoutes.LISTING_DETAIL

internal fun listingDetailRoute(listingId: String): String = ChildRoutes.listingDetail(listingId)

/** A private match, or anything else on the dispatch engine that is an item. */
internal fun privateItemRoute(itemId: String): String = ChildRoutes.item(itemId)

/** The form for a new listing. */
internal fun composeListingRoute(): String = ChildRoutes.COMPOSE_LISTING

/** Posting a task, as Create or ask's "Post a task" opens it. */
internal fun postTaskRoute(): String = ChildRoutes.composeGig(GigsCategory.All.key)

/** The Marketplace, and the list of open tasks. */
internal fun marketplaceRoute(): String = ChildRoutes.MARKETPLACE

internal fun tasksRoute(): String = ChildRoutes.GIGS_FEED

/** A seller's offers on an item. */
internal fun listingOffersRoute(listingId: String): String = ChildRoutes.listingOffers(listingId)

/** A listing's own form, on one of its steps. */
internal fun editListingRoute(
    listingId: String,
    step: String,
): String = ChildRoutes.editListing(listingId, step)

/** The chat with a buyer or a seller; the listing is its topic. */
internal fun listingChatRoute(
    userId: String,
    name: String,
    listingId: String,
    title: String,
): String =
    ChildRoutes.chatConversationFromPicker(
        userId = userId,
        displayName = name,
        initials = initialsFromName(name),
        verified = false,
        locality = null,
        topicType = "listing",
        topicRefId = listingId,
        topicTitle = title,
    )

/** A home's list of tasks. */
internal fun homeTasksRoute(homeId: String): String = ChildRoutes.homeTasks(homeId)

/** Its name doesn't say that anybody is away: addresses end up in logs. */
private const val VACATION_AWAY_KEY = "more"

/** Non-tab routes reachable from within the Hub stack. */
private object ChildRoutes {
    /** A name or an address in a route: a page reads "+" as it stands, so a space goes as "%20". */
    private fun words(text: String): String = java.net.URLEncoder.encode(text, "UTF-8").replace("+", "%20")

    const val MY_HOMES = "homes/my-homes"
    const val MY_CLAIMS = "homes/my-claims"
    const val ADD_HOME = "homes/add"
    const val COMES_BACK = "comesBack"
    const val ADD_HOME_WITH_TARGET = "$ADD_HOME?joinHome={joinHome}&address={address}&$COMES_BACK={$COMES_BACK}"

    fun joinHome(homeId: String): String = "$ADD_HOME?joinHome=$homeId"

    /** Add Home with its address search started from a saved address (null: a blank Add Home). */
    fun addHomeAt(address: String?): String =
        if (address.isNullOrBlank()) ADD_HOME else "$ADD_HOME?address=${android.net.Uri.encode(address)}"

    /**
     * A12.1 — "Find or Add Home" discovery. Search public-preview homes,
     * start a claim on one, add a missing address, or paste an invite
     * code. Mirrors RN `src/app/homes/find.tsx`.
     */
    const val FIND_HOME = "homes/find"

    /** Legacy waitlist route — redirects to [CREATE_BUSINESS]. */
    const val BUSINESS_WAITLIST = "businesses/waitlist"

    /** A12.10 — Create Business wizard route. */
    const val CREATE_BUSINESS = "businesses/new"

    /**
     * The business map's Claim it (founder, 2026-12-09): Create business at "Is this you?" with the chosen listing
     * (`cat:<pantopus_id>`) and its name.
     */
    const val CREATE_BUSINESS_CLAIM =
        "businesses/new/claim/{${BusinessClaimViewModel.CLAIM_CANDIDATE_KEY}}?" +
            "${BusinessClaimViewModel.CLAIM_NAME_KEY}={${BusinessClaimViewModel.CLAIM_NAME_KEY}}"

    fun createBusinessClaim(
        candidateId: String,
        name: String,
    ): String = "businesses/new/claim/${Uri.encode(candidateId)}?${BusinessClaimViewModel.CLAIM_NAME_KEY}=${Uri.encode(name)}"

    /** The business map (founder, 2026-12-09), while the server switch `business_map` is on: the side menu's Discover businesses. */
    const val BUSINESS_MAP = "business-map"

    /** [BUSINESS_MAP] as its destination names it, with what another screen may ask it to open on. */
    val BUSINESS_MAP_ROUTE = BUSINESS_MAP + BusinessMapOpening.ARGUMENTS.joinToString("&", prefix = "?") { "$it={$it}" }

    /** The map opened on what another screen shows; [BUSINESS_MAP] by itself opens where the person is. */
    fun businessMap(opening: BusinessMapOpening): String = "$BUSINESS_MAP?${opening.query()}"

    const val CLAIM_OWNERSHIP = "homes/{$CLAIM_OWNERSHIP_HOME_ID_KEY}/claim"

    /** Residency-verification variant of the evidence wizard. */
    const val VERIFY_RESIDENCY = "homes/{$CLAIM_OWNERSHIP_HOME_ID_KEY}/verify-residency"
    const val HOME_RESIDENCY = "homes/{$HOME_RESIDENCY_HOME_ID_KEY}/residency"

    /** Per-home issue tracker (`HomeIssue`) — distinct from maintenance. */
    const val HOME_ISSUES = "homes/{$HOME_ISSUES_HOME_ID_KEY}/issues"

    /** A12.5 / A12.6 — Verify landlord wizard. Pushed from the home
     *  dashboard's ownership-claim CTA when the home record marks
     *  the resident as a renter, or directly via the
     *  `pantopus://homes/:id/verify-landlord` deep link. */
    const val VERIFY_LANDLORD = "homes/{$VERIFY_LANDLORD_HOME_ID_KEY}/verify-landlord"

    /** The mailed code (`HomePostalScreen`). */
    const val POSTCARD_VERIFICATION =
        "homes/{$POSTCARD_VERIFICATION_HOME_ID_KEY}/verify-postcard"
    const val MAILBOX_SEARCH = "mailbox/search"

    /** A Christmas card opened from the Mailbox list: the other cards waiting, oldest first, comma-separated (plan Part 4). */
    const val MAILBOX_NEXT_CARDS_KEY = "nextCards"
    const val MAILBOX_ITEM_DETAIL = "mailbox/item/{$MAILBOX_ITEM_DETAIL_MAIL_ID_KEY}?$MAILBOX_NEXT_CARDS_KEY={$MAILBOX_NEXT_CARDS_KEY}"

    /**
     * Send a Christmas card, or today's card once it's sent (launch keys `holiday_cards` + `mailbox`), with a picture
     * chosen (a public card page), a person chosen ("Send Hazel a card" on a card they sent), or the card the assistant
     * drafted ([mailboxCardsDraft]).
     */
    const val MAILBOX_CARDS =
        "mailbox/cards?${SendCardViewModel.SEND_CARD_DESIGN_KEY}={${SendCardViewModel.SEND_CARD_DESIGN_KEY}}" +
            "&${SendCardViewModel.SEND_CARD_TO_USER_KEY}={${SendCardViewModel.SEND_CARD_TO_USER_KEY}}" +
            "&${SendCardViewModel.SEND_CARD_TO_NAME_KEY}={${SendCardViewModel.SEND_CARD_TO_NAME_KEY}}" +
            "&$SEND_CARD_SAME_PICTURE_KEY={$SEND_CARD_SAME_PICTURE_KEY}" +
            "&${SendCardViewModel.SEND_CARD_SHELF_KEY}={${SendCardViewModel.SEND_CARD_SHELF_KEY}}" +
            "&${AIComposerDrafts.KEY}={${AIComposerDrafts.KEY}}"

    /** "Send a card": every occasion on one sheet, with a box that finds one. */
    const val CARD_SHEET = "cards"

    /** A card's own page on the website, inside the app: every card but Christmas is made there. */
    const val CARD_PAGE = "cards/{${CardPageViewModel.SLUG_KEY}}"

    fun cardPage(slug: String): String = "cards/$slug"

    /**
     * A card from the sheet, or from a door that leads straight to one: Christmas in the app's own screens, every other on its
     * page. What goes along is handed over beside the route, never in it ([CardGoings]).
     */
    fun card(
        kind: CardSheetKind,
        going: CardGoing = CardGoing(),
    ): String {
        if (kind.kind == CardSheetList.CHRISTMAS) return mailboxCards(null)
        CardGoings.put(kind.slug, going)
        return cardPage(kind.slug)
    }

    /** A card the person sent, opened from Sent in the Mailbox (launch key `mailbox`). */
    const val MAILBOX_SENT_CARD = "mailbox/sent/{$MAIL_SENT_CARD_ID_KEY}"

    /** T6.5e (P19.5) — Mailbox Vault list. Personal pillar. */
    const val MAILBOX_VAULT = "mailbox/vault"
    const val HOME_DASHBOARD = "homes/{$HOME_DASHBOARD_HOME_ID_KEY}"

    /** "Your home's record" for a Home (the Home profile's button and the `/homes/:id/record` link). */
    const val HOME_RECORD = "homes/{${HomeRecordViewModel.HOME_ID_KEY}}/record"

    fun homeRecord(homeId: String): String = "homes/$homeId/record"

    /** "Tax appeal" for one of the person's homes; their default one without it. */
    const val TAX_APPEAL = "tax-appeal?${TaxAppealViewModel.HOME_KEY}={${TaxAppealViewModel.HOME_KEY}}"

    fun taxAppeal(homeId: String?): String = if (homeId == null) "tax-appeal" else "tax-appeal?${TaxAppealViewModel.HOME_KEY}=$homeId"

    /**
     * W3 — Place Intelligence dashboard for a home. The Home tab
     * auto-navigates here when the user has a primary home; the switcher
     * re-pushes it for another home.
     */
    const val PLACE_DASHBOARD = "place/{$PLACE_DASHBOARD_HOME_ID_KEY}"

    fun placeDashboard(homeId: String): String = "place/$homeId"

    /** Wedge v2 §2 — the privacy mirror: this home as a neighbor sees it. */
    const val PLACE_PRIVACY_MIRROR = "place/{$PRIVACY_MIRROR_HOME_ID_KEY}/privacy"

    fun placePrivacyMirror(homeId: String): String = "place/$homeId/privacy"

    /** W4 — a Place group-detail page (today / your-home / risk / …). */
    const val PLACE_DETAIL = "place/{$PLACE_DETAIL_HOME_ID_KEY}/detail/{$PLACE_DETAIL_SLUG_KEY}"

    fun placeDetail(
        homeId: String,
        slug: String,
    ): String = "place/$homeId/detail/$slug"

    const val SAVED_PLACE_DETAIL = "saved-place/{$PLACE_DETAIL_SAVED_ID_KEY}/detail/{$PLACE_DETAIL_SLUG_KEY}"

    fun savedPlaceDetail(
        id: String,
        slug: String,
    ): String = "saved-place/$id/detail/$slug"

    /** W4 — the full Today's Pulse signal stream. */
    const val PLACE_PULSE = "place/{$PLACE_PULSE_HOME_ID_KEY}/pulse"

    fun placePulse(homeId: String): String = "place/$homeId/pulse"

    /** W5 — the verify status screen (B2 → B3/B4) after a method choice. */
    const val PLACE_VERIFY_STATUS =
        "place/{$PLACE_VERIFY_HOME_ID_KEY}/verify/{$PLACE_VERIFY_METHOD_KEY}" +
            "?$PLACE_VERIFY_ADDRESS_KEY={$PLACE_VERIFY_ADDRESS_KEY}"

    /** Percent-encoded: the route's query is read back with URI decoding, which keeps a form-encoded "+" as is. */
    fun placeVerifyStatus(
        homeId: String,
        method: String,
        address: String,
    ): String = "place/$homeId/verify/$method?$PLACE_VERIFY_ADDRESS_KEY=${android.net.Uri.encode(address)}"

    /** W7 D1 — compose a verified-neighbor heads-up (carries the address). */
    const val NEIGHBOR_COMPOSE =
        "place/{$NEIGHBOR_COMPOSE_HOME_ID_KEY}/message?$NEIGHBOR_COMPOSE_ADDRESS_KEY={$NEIGHBOR_COMPOSE_ADDRESS_KEY}"

    fun neighborCompose(
        homeId: String,
        address: String,
    ): String = "place/$homeId/message?$NEIGHBOR_COMPOSE_ADDRESS_KEY=${words(address)}"

    /** W7 — the verified-neighbor inbox list. */
    const val NEIGHBOR_INBOX = "place/neighbor-inbox"

    /**
     * "Verified homes nearby" (founder decision 2026-11-07): the density window, the meter and the invite, from Place's
     * Verified neighbors rows and `/nearby` links.
     */
    const val VERIFIED_HOMES_NEARBY = "place/verified-homes-nearby"

    /** W7 D2 — a single received verified-neighbor message. */
    const val NEIGHBOR_MESSAGE = "place/neighbor-message/{$NEIGHBOR_MESSAGE_ID_KEY}"

    fun neighborMessage(messageId: String): String = "place/neighbor-message/$messageId"

    /** Bills list (T5.2.2 / P13). */
    const val HOME_BILLS = "homes/{$BILLS_HOME_ID_KEY}/bills"

    /** Bill detail (read-mostly summary, mark-paid / remove). */
    const val BILL_DETAIL =
        "homes/{$BILL_DETAIL_HOME_ID_KEY}/bills/{$BILL_DETAIL_BILL_ID_KEY}"

    /** Add Bill wizard. */
    const val ADD_BILL = "homes/{$ADD_BILL_HOME_ID_KEY}/bills/new"

    /** Edit Bill wizard — same screen, hydrated from the existing row.
     *  The VM reads the bill id from its `SavedStateHandle`. */
    const val EDIT_BILL =
        "homes/{$ADD_BILL_HOME_ID_KEY}/bills/{$ADD_BILL_BILL_ID_KEY}/edit"

    /** Pets list per home (T5.2.1). */
    const val HOME_PETS = "homes/{$PETS_LIST_HOME_ID_KEY}/pets"

    /** Build the concrete path for a home pets list. */
    fun homePets(homeId: String): String = "homes/$homeId/pets"

    /** Home calendar per home (T6.4c / P18). */
    const val HOME_CALENDAR = "homes/{$HOME_CALENDAR_HOME_ID_KEY}/calendar"

    /** Build the concrete path for a home calendar. */
    fun homeCalendar(homeId: String): String = "homes/$homeId/calendar"

    /**
     * P2.7 — Add / edit calendar event form. Optional query params carry
     * the editing event id and a prefilled category when arriving from
     * the empty-state quick-start tiles.
     */
    const val ADD_CALENDAR_EVENT =
        "homes/{$ADD_EVENT_HOME_ID_KEY}/events/new" +
            "?$ADD_EVENT_EVENT_ID_KEY={$ADD_EVENT_EVENT_ID_KEY}" +
            "&$ADD_EVENT_PREFILLED_CATEGORY_KEY={$ADD_EVENT_PREFILLED_CATEGORY_KEY}"

    /** Build the concrete path for the calendar event form. */
    fun addCalendarEvent(
        homeId: String,
        eventId: String? = null,
        prefilledCategory: String? = null,
    ): String {
        val base = "homes/$homeId/events/new"
        val params =
            buildList {
                if (eventId != null) add("$ADD_EVENT_EVENT_ID_KEY=${java.net.URLEncoder.encode(eventId, "UTF-8")}")
                if (prefilledCategory != null) {
                    add("$ADD_EVENT_PREFILLED_CATEGORY_KEY=${words(prefilledCategory)}")
                }
            }
        return if (params.isEmpty()) base else "$base?${params.joinToString("&")}"
    }

    /** P2.7 — Read-only calendar event detail. */
    const val CALENDAR_EVENT_DETAIL =
        "homes/{$EVENT_DETAIL_HOME_ID_KEY}/events/{$EVENT_DETAIL_EVENT_ID_KEY}"

    /** Build the concrete path for a calendar event detail. */
    fun calendarEventDetail(
        homeId: String,
        eventId: String,
    ): String = "homes/$homeId/events/$eventId"

    /** Emergency info per home (T6.4b / P17). */
    const val HOME_EMERGENCY = "homes/{$EMERGENCY_HOME_ID_KEY}/emergency"

    /** Build the concrete path for a home emergency info screen. */
    fun homeEmergency(homeId: String): String = "homes/$homeId/emergency"

    /** Add Emergency Info form (P2.8). */
    const val ADD_EMERGENCY_INFO =
        "homes/{$ADD_EMERGENCY_HOME_ID_KEY}/emergency/new"

    /** Build the concrete path for the Add Emergency Info form. */
    fun addEmergencyInfo(homeId: String): String = "homes/$homeId/emergency/new"

    /** Edit Emergency Info form (P2.8). The form's VM reads the
     *  emergencyId from SavedStateHandle and seeds itself from the
     *  parent list. */
    const val EDIT_EMERGENCY_INFO =
        "homes/{$ADD_EMERGENCY_HOME_ID_KEY}/emergency/{$ADD_EMERGENCY_ITEM_ID_KEY}/edit"

    /** Build the concrete path for the Edit Emergency Info form. */
    fun editEmergencyInfo(
        homeId: String,
        emergencyId: String,
    ): String = "homes/$homeId/emergency/$emergencyId/edit"

    /** Emergency item detail (P2.8). */
    const val EMERGENCY_ITEM =
        "homes/{$EMERGENCY_DETAIL_HOME_ID_KEY}/emergency/{$EMERGENCY_DETAIL_ITEM_ID_KEY}"

    /** Build the concrete path for an emergency item detail. */
    fun emergencyItem(
        homeId: String,
        emergencyId: String,
    ): String = "homes/$homeId/emergency/$emergencyId"

    /** Documents per home (T6.4b / P17). */
    const val HOME_DOCS = "homes/{$DOCUMENTS_HOME_ID_KEY}/docs"

    /** Build the concrete path for a home documents screen. */
    fun homeDocs(homeId: String): String = "homes/$homeId/docs"

    /** P2.10 — Upload document form for a home. */
    const val UPLOAD_DOCUMENT = "homes/{$UPLOAD_DOCUMENT_HOME_ID_KEY}/docs/new"

    /** Build the concrete path for the upload document form. */
    fun uploadDocument(homeId: String): String = "homes/$homeId/docs/new"

    /** P2.10 — Document detail (preview + metadata + footer actions). */
    const val DOCUMENT_DETAIL =
        "homes/{$DOCUMENT_DETAIL_HOME_ID_KEY}/docs/{$DOCUMENT_DETAIL_DOC_ID_KEY}"

    /** Build the concrete path for the document detail screen. */
    fun documentDetail(
        homeId: String,
        documentId: String,
    ): String = "homes/$homeId/docs/$documentId"

    /** P4.5 — Document Search surface (title / tags / category). */
    const val DOCUMENT_SEARCH = "homes/{$DOCUMENTS_HOME_ID_KEY}/docs/search"

    /** Build the concrete path for the document search screen. */
    fun documentSearch(homeId: String): String = "homes/$homeId/docs/search"

    /** Packages list per home (T6.3d / P14). */
    const val HOME_PACKAGES = "homes/{$PACKAGES_HOME_ID_KEY}/packages"

    /** Package detail (read-mostly summary, mark-picked-up / remove). */
    const val PACKAGE_DETAIL =
        "homes/{$PACKAGE_DETAIL_HOME_ID_KEY}/packages/{$PACKAGE_DETAIL_PACKAGE_ID_KEY}"

    /** Log a package — single-page form (T6.3d). */
    const val LOG_PACKAGE = "homes/{$LOG_PACKAGE_HOME_ID_KEY}/packages/new"

    /** Build the concrete path for a home packages list. */
    fun homePackages(homeId: String): String = "homes/$homeId/packages"

    /** Build the concrete path for a package detail. */
    fun packageDetail(
        homeId: String,
        packageId: String,
    ): String = "homes/$homeId/packages/$packageId"

    /** Build the concrete path for the Log Package form. */
    fun logPackage(homeId: String): String = "homes/$homeId/packages/new"

    /** Polls list per home (T6.3e / P13). */
    const val HOME_POLLS = "homes/{$POLLS_HOME_ID_KEY}/polls"

    /** Poll detail (T6.3e / P13). */
    const val POLL_DETAIL = "homes/{$POLL_DETAIL_HOME_ID_KEY}/polls/{$POLL_DETAIL_POLL_ID_KEY}"

    /** Build the concrete path for a home polls list. */
    fun homePolls(homeId: String): String = "homes/$homeId/polls"

    /** Build the concrete path for a poll detail. */
    fun pollDetail(
        homeId: String,
        pollId: String,
    ): String = "homes/$homeId/polls/$pollId"

    /** Start-a-poll composer (P2.5). */
    const val START_POLL = "homes/{$START_POLL_HOME_ID_KEY}/polls/new"

    /** Build the concrete path for the Start-a-Poll form. */
    fun startPoll(homeId: String): String = "homes/$homeId/polls/new"

    /** Access codes per home (T6.4a). `homeName` rides as a query so the
     *  designed 2-line top bar can render without a second fetch. */
    const val ACCESS_CODES_HOME_ID_KEY = "homeId"
    const val ACCESS_CODES_HOME_NAME_KEY = "homeName"
    const val ACCESS_CODES =
        "homes/{$ACCESS_CODES_HOME_ID_KEY}/access?$ACCESS_CODES_HOME_NAME_KEY={$ACCESS_CODES_HOME_NAME_KEY}"

    /** Build the concrete path for the access codes screen. */
    fun accessCodes(
        homeId: String,
        homeName: String?,
    ): String {
        val encoded = homeName?.let(::words) ?: ""
        return "homes/$homeId/access?$ACCESS_CODES_HOME_NAME_KEY=$encoded"
    }

    /**
     * Add / Edit access code form (P3.1). `secretId` set ⇒ edit
     * existing. `category` pre-selects the matching tile when reached
     * from the empty-state quick-starts. Both optional via the query
     * string.
     */
    const val EDIT_ACCESS_CODE =
        "homes/{$EDIT_ACCESS_CODE_HOME_ID_KEY}/access/edit" +
            "?$EDIT_ACCESS_CODE_SECRET_ID_KEY={$EDIT_ACCESS_CODE_SECRET_ID_KEY}" +
            "&$EDIT_ACCESS_CODE_CATEGORY_KEY={$EDIT_ACCESS_CODE_CATEGORY_KEY}"

    /** Build the concrete path for the Add / Edit access code form. */
    fun editAccessCode(
        homeId: String,
        secretId: String?,
        category: String?,
    ): String {
        val encodedSecret = secretId?.let { java.net.URLEncoder.encode(it, "UTF-8") } ?: ""
        val encodedCategory = category?.let { java.net.URLEncoder.encode(it, "UTF-8") } ?: ""
        return "homes/$homeId/access/edit" +
            "?$EDIT_ACCESS_CODE_SECRET_ID_KEY=$encodedSecret" +
            "&$EDIT_ACCESS_CODE_CATEGORY_KEY=$encodedCategory"
    }

    /** P4.6 — Access codes search. Reuses the shared SearchListShell.
     *  `homeId` scopes the corpus to one home and matches
     *  `AccessCodesSearchViewModel.HOME_ID_KEY`. */
    const val ACCESS_CODES_SEARCH = "homes/{$ACCESS_CODES_HOME_ID_KEY}/access/search"

    /** Build the concrete path for the Access codes search screen. */
    fun accessCodesSearch(homeId: String): String = "homes/$homeId/access/search"

    /** Household tasks list per home (T6.3c / P11). */
    const val HOME_TASKS = "homes/{$HOUSEHOLD_TASKS_HOME_ID_KEY}/tasks"

    const val HOUSEHOLD_TASK_DETAIL =
        "homes/{$ADD_HOUSEHOLD_TASK_HOME_ID_KEY}/tasks/{$ADD_HOUSEHOLD_TASK_TASK_ID_KEY}/detail"

    fun householdTaskDetail(
        homeId: String,
        taskId: String,
    ): String = "homes/$homeId/tasks/$taskId/detail"

    /** Build the concrete path for a home household tasks list. */
    fun homeTasks(homeId: String): String = "homes/$homeId/tasks"

    /** P2.4 — Add a new household task. Reached from the household
     *  tasks list FAB and the empty-state CTA. */
    const val ADD_HOUSEHOLD_TASK = "homes/{$ADD_HOUSEHOLD_TASK_HOME_ID_KEY}/tasks/new"

    /** Build the concrete path for the Add Household Task form. */
    fun addHouseholdTask(homeId: String): String = "homes/$homeId/tasks/new"

    /** P2.4 — Edit an existing household task. Reached from the
     *  "Edit recurring" overflow action on a Recurring row. */
    const val EDIT_HOUSEHOLD_TASK =
        "homes/{$ADD_HOUSEHOLD_TASK_HOME_ID_KEY}/tasks/{$ADD_HOUSEHOLD_TASK_TASK_ID_KEY}/edit?focusDueDate={focusDueDate}"

    /** Build the concrete path for the Edit Household Task form. */
    fun editHouseholdTask(
        homeId: String,
        taskId: String,
        focusDueDate: Boolean = false,
    ): String = "homes/$homeId/tasks/$taskId/edit?focusDueDate=$focusDueDate"

    /** Maintenance list per home (T6.3b / P10). */
    const val HOME_MAINTENANCE = "homes/{$MAINTENANCE_HOME_ID_KEY}/maintenance"

    /** Build the concrete path for a home maintenance list. */
    fun homeMaintenance(homeId: String): String = "homes/$homeId/maintenance"

    /** P2.9 — Log a new maintenance entry. */
    const val LOG_MAINTENANCE = "homes/{$LOG_MAINTENANCE_HOME_ID_KEY}/maintenance/new"

    /** Build the concrete path for the log-maintenance form. */
    fun logMaintenance(homeId: String): String = "homes/$homeId/maintenance/new"

    /** P2.9 — Edit an existing maintenance entry. */
    const val EDIT_MAINTENANCE =
        "homes/{$LOG_MAINTENANCE_HOME_ID_KEY}/maintenance/{$LOG_MAINTENANCE_TASK_ID_KEY}/edit"

    /** Build the concrete path for the edit-maintenance form. */
    fun editMaintenance(
        homeId: String,
        taskId: String,
    ): String = "homes/$homeId/maintenance/$taskId/edit"

    /** P2.9 — Maintenance detail surface. */
    const val MAINTENANCE_DETAIL =
        "homes/{$MAINTENANCE_DETAIL_HOME_ID_KEY}/maintenance/{$MAINTENANCE_DETAIL_TASK_ID_KEY}"

    /** Build the concrete path for the maintenance detail screen. */
    fun maintenanceDetail(
        homeId: String,
        taskId: String,
    ): String = "homes/$homeId/maintenance/$taskId"

    /** Owners list per home (P15 / T6.3g). The Owners VM pulls the
     *  viewer's id from [AuthRepository] internally, so no extra arg
     *  needs to ride on the route. */
    const val HOME_OWNERS = "homes/{$OWNERS_LIST_HOME_ID_KEY}/owners"

    /** Build the concrete path for a home owners list. */
    fun homeOwners(homeId: String): String = "homes/$homeId/owners"

    /** H6 — per-home **owner** claim review (ownership + residency
     *  claims on this home). Distinct from the admin `review-claims`
     *  queue mounted elsewhere in this file. */
    const val HOME_CLAIM_REVIEW = "homes/{$HOME_CLAIM_REVIEW_HOME_ID_KEY}/owners/review-claims?reviewTab={reviewTab}"

    /** Build the concrete path for the per-home claim-review screen. */
    fun homeClaimReview(
        homeId: String,
        residency: Boolean = false,
    ): String = "homes/$homeId/owners/review-claims?reviewTab=${if (residency) "residency" else "ownership"}"

    /** Members list per home (T6.3a / P9); `tab` opens a notification's section. */
    const val HOME_MEMBERS = "homes/{$MEMBERS_LIST_HOME_ID_KEY}/members?tab={$MEMBERS_LIST_TAB_KEY}"

    /** Build the concrete path for a home members list. */
    fun homeMembers(
        homeId: String,
        tab: String? = null,
    ): String = if (tab == null) "homes/$homeId/members" else "homes/$homeId/members?tab=$tab"

    /** A14.1 (P5.1) — Per-home Settings index. */
    const val HOME_SETTINGS = "homes/{$HOME_SETTINGS_HOME_ID_KEY}/settings"

    /** Build the concrete path for the per-home Settings index. */
    fun homeSettings(homeId: String): String = "homes/$homeId/settings"

    /** A14.2 (P5.1) — Per-home Security toggles. */
    const val HOME_SECURITY = "homes/{$HOME_SECURITY_HOME_ID_KEY}/settings/security"

    /** Build the concrete path for the per-home Security screen. */
    fun homeSecurity(homeId: String): String = "homes/$homeId/settings/security"

    /** A14.2 (policy variant) — per-home ownership security policy. */
    const val HOME_OWNERSHIP_SECURITY =
        "homes/{$HOME_OWNERSHIP_SECURITY_HOME_ID_KEY}/settings/ownership-security"

    /** Build the concrete path for the per-home Ownership & Security screen. */
    fun homeOwnershipSecurity(homeId: String): String = "homes/$homeId/settings/ownership-security"

    const val LEAVE_HOME = "homes/{$LEAVE_HOME_HOME_ID_KEY}/settings/leave"

    fun leaveHome(homeId: String): String = "homes/$homeId/settings/leave"

    const val CANCEL_CLAIM = "homes/{$CANCEL_CLAIM_HOME_ID_KEY}/settings/cancel-claim"

    fun cancelClaim(homeId: String): String = "homes/$homeId/settings/cancel-claim"

    const val HOME_PHOTOS = "homes/{$HOME_SETTINGS_HOME_ID_KEY}/settings/photos"

    fun homePhotos(homeId: String): String = "homes/$homeId/settings/photos"

    const val TRUSTED_NEIGHBORS = "homes/{$HOME_SETTINGS_HOME_ID_KEY}/settings/trusted-neighbors"

    fun trustedNeighbors(homeId: String): String = "homes/$homeId/settings/trusted-neighbors"

    const val HOME_NOTIFICATIONS = "homes/{$HOME_SETTINGS_HOME_ID_KEY}/settings/notifications"

    fun homeNotifications(homeId: String): String = "homes/$homeId/settings/notifications"

    const val PROPERTY_CORRECTION = "homes/{$PROPERTY_CORRECTION_HOME_ID_KEY}/property/correction"

    fun propertyCorrection(homeId: String): String = "homes/$homeId/property/correction"

    const val PUBLIC_PROFILE = "users/{$PUBLIC_PROFILE_USER_ID_KEY}?$PUBLIC_PROFILE_TAB_KEY={$PUBLIC_PROFILE_TAB_KEY}"

    /** P1.6 — Typed Business **public** profile screen (A10.6). `businessId`
     *  is the business User UUID. Lives at the singular `business/{id}` so the
     *  plural `businesses/{id}` is free for the A10.7 owner view (B1.6). */
    const val BUSINESS_PROFILE =
        "business/{$BUSINESS_PROFILE_BUSINESS_ID_KEY}?$BUSINESS_PROFILE_REVIEW_KEY={$BUSINESS_PROFILE_REVIEW_KEY}" +
            "&$BUSINESS_PROFILE_SOURCE_KEY={$BUSINESS_PROFILE_SOURCE_KEY}&$BUSINESS_PROFILE_ITEM_KEY={$BUSINESS_PROFILE_ITEM_KEY}" +
            "&$BUSINESS_PROFILE_BAG_KEY={$BUSINESS_PROFILE_BAG_KEY}&$BUSINESS_PROFILE_OFFER_KEY={$BUSINESS_PROFILE_OFFER_KEY}" +
            "&$BUSINESS_PROFILE_PREFILL_KEY={$BUSINESS_PROFILE_PREFILL_KEY}&$BUSINESS_PROFILE_PICKUP_KEY={$BUSINESS_PROFILE_PICKUP_KEY}" +
            "&$BUSINESS_PROFILE_PLACE_KEY={$BUSINESS_PROFILE_PLACE_KEY}&$BUSINESS_PROFILE_SEEN_KEY={$BUSINESS_PROFILE_SEEN_KEY}" +
            "&$BUSINESS_PROFILE_MARK_KEY={$BUSINESS_PROFILE_MARK_KEY}"

    /**
     * Build the concrete path for a Business Profile. [source] (Wave F §4.1) says where it was opened from, so its
     * first read counts one page view from there: `business_map`, `business_moment`, `pulse_reply` or `search`.
     */
    fun businessProfile(
        businessId: String,
        review: Boolean = false,
        source: String? = null,
        /** Wave D: what the page opens on to order from: an item, the bag, a mail coupon. */
        opening: StorefrontOpening = StorefrontOpening(),
    ): String {
        val query =
            listOfNotNull(
                "$BUSINESS_PROFILE_REVIEW_KEY=true".takeIf { review },
                source?.let { "$BUSINESS_PROFILE_SOURCE_KEY=$it" },
                opening.itemId?.let { "$BUSINESS_PROFILE_ITEM_KEY=${Uri.encode(it)}" },
                "$BUSINESS_PROFILE_MARK_KEY=true".takeIf { opening.marksItem },
                "$BUSINESS_PROFILE_BAG_KEY=true".takeIf { opening.bag },
                opening.offerDeliveryId?.let { "$BUSINESS_PROFILE_OFFER_KEY=${Uri.encode(it)}" },
                opening.prefill?.let { "$BUSINESS_PROFILE_PREFILL_KEY=${Uri.encode(it)}" },
                opening.pickupAt?.let { "$BUSINESS_PROFILE_PICKUP_KEY=${Uri.encode(it)}" },
                (opening.suggested?.placeId ?: opening.searchPlaceId)?.let { "$BUSINESS_PROFILE_PLACE_KEY=${Uri.encode(it)}" },
                opening.suggested?.seenCents?.let { "$BUSINESS_PROFILE_SEEN_KEY=$it" },
            )
        return "business/$businessId" + if (query.isEmpty()) "" else "?" + query.joinToString("&")
    }

    /** P4.2 — A13.10 Edit Business Page (owner-only). Pushed from the
     *  `BusinessProfileScreen` overflow when `viewerIsOwner` is true,
     *  and from the `pantopus://businesses/:id/page-editor` deep link. */
    const val EDIT_BUSINESS_PAGE = "businesses/{$EDIT_BUSINESS_PAGE_BUSINESS_ID_KEY}/page-editor"

    /** Build the concrete path for the Edit Business Page editor. */
    fun editBusinessPage(businessId: String): String = "businesses/$businessId/page-editor"

    /** Where what keeps customers from a service is mended: its page's phone and website, payouts, or the address and hours. */
    fun fixingBooking(
        businessId: String,
        fix: String,
    ): String =
        when (fix) {
            "payouts" -> businessPaymentsOwner(businessId)
            "phone", "website" -> editBusinessPage(businessId)
            else -> businessLocations(businessId)
        }

    /** C4 — the custom Pages CMS index (create / delete / revision history).
     *  Distinct from [EDIT_BUSINESS_PAGE], which edits business profile fields. */
    const val BUSINESS_PAGES = "businesses/{$BUSINESS_PAGES_BUSINESS_ID_KEY}/pages"

    fun businessPages(businessId: String): String = "businesses/$businessId/pages"

    /** C4 — the block builder for one custom page. */
    const val BUSINESS_PAGE_BLOCKS =
        "businesses/{$PAGE_BLOCKS_BUSINESS_ID_KEY}/pages/{$PAGE_BLOCKS_PAGE_ID_KEY}/blocks" +
            "?pageTitle={$PAGE_BLOCKS_PAGE_TITLE_KEY}"

    fun businessPageBlocks(
        businessId: String,
        pageId: String,
        pageTitle: String,
    ): String = "businesses/$businessId/pages/$pageId/blocks?pageTitle=${Uri.encode(pageTitle)}"

    /** C4 — the public profile opened on a named custom page, reached from
     *  `pantopus://b/:username/:slug`. */
    const val BUSINESS_PROFILE_PAGE =
        "business/{$BUSINESS_PROFILE_BUSINESS_ID_KEY}/page/{$BUSINESS_PROFILE_PAGE_SLUG_KEY}"

    fun businessProfilePage(
        businessId: String,
        pageSlug: String,
    ): String = "business/$businessId/page/${Uri.encode(pageSlug)}"

    const val PULSE_POST = "posts/{$PULSE_POST_DETAIL_ID_KEY}?reply={$PULSE_POST_REPLY_KEY}"

    /** Around you's Story Reader over Today (`CONTRACT.md` §3.6): a story's id, its post's id or its slug. */
    const val AROUND_STORY = "today/around/{$STORY_READER_KEY}"

    fun aroundStory(key: String): String = "today/around/${Uri.encode(key)}"

    const val INVITE_OWNER =
        "homes/{$INVITE_OWNER_HOME_ID_KEY}/invite?email={$INVITE_OWNER_CURRENT_EMAIL_KEY}"
    const val DISAMBIGUATE_MAIL = "mailbox/disambiguate/{$DISAMBIGUATE_MAIL_ID_KEY}"

    /** Mail routing queue — the disambiguation lane behind the Mailbox
     *  root's "N items need routing" banner. Walks
     *  `GET /api/mailbox/v2/pending` and resolves each row. */
    const val MAIL_ROUTING_QUEUE = "mailbox/routing-queue"

    /** Notifications center (T4.1). Reached from the Hub bell icon. */
    const val NOTIFICATIONS = "notifications"

    /**
     * S5 — the same screen with the optional identity-firewall zone arg.
     * The NavHost registers this pattern, so a plain `NOTIFICATIONS`
     * navigate still matches with `context == null`. The Hub megaphone
     * navigates with `context=audience` so the Beacon stream opens
     * directly (RN `?context=audience`).
     */
    const val NOTIFICATIONS_ROUTE = "notifications?context={context}"

    /** Query-arg key for [NOTIFICATIONS_ROUTE]. */
    const val NOTIFICATIONS_CONTEXT_KEY = "context"

    /** Builder for the zone-scoped notifications route. */
    fun notificationsZone(context: String): String = "notifications?context=$context"

    /** Connections center (T5.2.3). Reached from the You / Me action grid
     *  or via `pantopus://connections`. */
    const val CONNECTIONS = "connections"

    /**
     * The same screen with the optional `tab` arg from a `connections?tab=`
     * link. The NavHost registers this pattern, so a plain [CONNECTIONS]
     * navigate still matches with `tab == null`.
     */
    const val CONNECTIONS_ROUTE = "connections?tab={tab}"

    /** Query-arg key for [CONNECTIONS_ROUTE]. */
    const val CONNECTIONS_TAB_KEY = "tab"

    /** Builder for Connections opened on a linked tab. */
    fun connections(tab: String): String = "connections?tab=${Uri.encode(tab)}"

    /** Cross-listing Offers (T5.2.4). Reached from the You tab. */
    const val OFFERS = "offers"

    /** My bids (T5.3.1). Reached from the You tab "My bids" action tile. */
    const val MY_BIDS = "my-bids"

    /** My tasks V2 (T5.3.2). Reached from the You tab "My gigs" action tile. */
    const val MY_TASKS = "my-tasks"

    /** P2.2 — Post-a-Task wizard. Reached from the My tasks FAB / empty CTA. */
    const val COMPOSE_TASK = "compose-task"

    /** My posts (T5.3.3). Reached from the You / Me Activity-section row. */
    const val MY_POSTS = "my-posts"

    /**
     * The same screen with the optional `tab` arg (the "Saved." toast's View opens Saved). The NavHost registers this
     * pattern, so a plain [MY_POSTS] navigate still matches with `tab == null`.
     */
    const val MY_POSTS_ROUTE = "my-posts?tab={tab}"

    /** Query-arg key for [MY_POSTS_ROUTE]. */
    const val MY_POSTS_TAB_KEY = "tab"

    /** Builder for My posts opened on one tab (`MyPostsTab.SAVED`, …). */
    fun myPosts(tab: String): String = "my-posts?tab=${Uri.encode(tab)}"

    /** Discover hub (T5.4.1 / P11). Reached from the Hub Discovery rail's
     *  "See all" CTA or via `pantopus://discover-hub`. */
    const val DISCOVER_HUB = "discover-hub"

    /** Discover businesses (T5.4.2 / P12). Until P12 lands, the Discover
     *  hub Businesses "See all" pushes here and renders a placeholder. */
    const val DISCOVER_BUSINESSES = "discover-businesses"

    /** "Order, book & shop" (nav simplification spec 2.1b): the doorway behind 🔍, Today's Order & Book and the menu's row. */
    const val ORDER_BOOK_SHOP = "shop"

    /** Hub menu icon target. Replaced by Settings in T3.1. */
    const val MENU = "settings"

    /** P1.4 — Settings → Edit profile. Pushed from the Hub menu and
     *  from the You tab's "Edit profile" section row. */
    const val EDIT_PROFILE = "profile/edit"

    /** Edit profile with "Who sees your city" open: Who sees what's city note, "Change it". */
    const val EDIT_PROFILE_CITY = "profile/edit/city"

    /** Notification preferences (T3.1). */
    const val SETTINGS_NOTIFICATIONS = "settings/notifications"

    /** Privacy preferences (T3.1). */
    const val SETTINGS_PRIVACY = "settings/privacy"

    /** Settings → Delete account: Privacy, opened at its Delete part. */
    const val SETTINGS_PRIVACY_DELETE = "settings/privacy/delete"

    /** Wave A — Privacy → "Businesses that know me" (board U1). */
    const val SETTINGS_BUSINESSES_THAT_KNOW_ME = "settings/privacy/businesses"

    /** P8 / T6.2c — Settings → Blocked users. */
    const val SETTINGS_BLOCKED_USERS = "settings/blocks"

    /** P8 / T6.2c — Settings → Password. */
    const val SETTINGS_PASSWORD = "settings/password"

    /** P8 / T6.2c — Settings → Verification (status grid). */
    const val SETTINGS_VERIFICATION = "settings/verification"

    /** Persistent login — Settings → Security → Devices & sessions. */
    const val SETTINGS_DEVICES = "settings/devices"

    /** P8 / T6.2c — Settings → Help (static FAQ + contact CTA). */
    const val SETTINGS_HELP = "settings/help"

    /** Settings → Help → Send feedback: the in-app feedback form (Google Play's Child Safety Standards policy). */
    const val SETTINGS_FEEDBACK = "settings/help/feedback?$FEEDBACK_ABOUT_KEY={$FEEDBACK_ABOUT_KEY}"

    /** The same form about one thing: "Order P-1042, Mill Café" (contract 14, section 7.2). */
    fun feedbackAbout(about: String?): String =
        "settings/help/feedback" + (about?.let { "?$FEEDBACK_ABOUT_KEY=${android.net.Uri.encode(it)}" } ?: "")

    /** Help's “Tips for each screen” (guidance cards, spec §4): the tab cards, each shown again on a tap. */
    const val GUIDANCE_TIPS = "settings/help/tips"

    /** P8 / T6.2c — Settings → Legal (TOC). */
    const val SETTINGS_LEGAL = "settings/legal"

    /** P8 / T6.2c — Settings → Legal → :doc (markdown viewer). */
    const val SETTINGS_LEGAL_DOC_KEY = "doc"
    const val SETTINGS_LEGAL_CONTENT = "settings/legal/{$SETTINGS_LEGAL_DOC_KEY}"

    fun settingsLegalContent(doc: String): String = "settings/legal/${java.net.URLEncoder.encode(doc, "UTF-8")}"

    /** P8 / T6.2c — Settings → About. */
    const val SETTINGS_ABOUT = "settings/about"

    /** P5.2 / A14.6 — Settings → Payments (payments-out · Stripe setup
     *  · payout routing). Distinct from `pantopus://wallet` (earnings-in). */
    const val SETTINGS_PAYMENTS = "settings/payments"

    /**
     * Profile / account hub — reached from the Hub avatar (no longer a bottom
     * tab). `?tab=receipt` is the `monthly_receipt` push target and opens with
     * the Monthly Receipt card expanded (RN `/(tabs)/profile?tab=receipt`).
     */
    const val PROFILE = "profile?tab={tab}"

    /** Nav arg key for [PROFILE]'s `?tab=`. */
    const val PROFILE_TAB_KEY = "tab"

    fun profile(tab: String? = null): String = "profile?tab=${Uri.encode(tab.orEmpty())}"

    /** Profiles & Privacy / Identity Center (T3.2). */
    const val IDENTITY_CENTER = "identity-center"

    /** Public Profile management / Creator audience dashboard (T3.3). */
    const val AUDIENCE_PROFILE = "audience-profile"

    /** A21.1 — "My Beacon": the signed-in user's own public Beacon profile
     *  (owner role). Reached from the navigation drawer. No handle arg ⇒
     *  the VM resolves the owner via `GET /personas/me`. */
    const val MY_BEACON = "my-beacon"

    /** A21.1 — another user's public Beacon profile by handle (visitor role).
     *  Reached from the Following list. `{handle}` must match
     *  [BEACON_HANDLE_KEY] so the VM reads it from the SavedStateHandle. */
    const val BEACON_PROFILE = "beacon/{$BEACON_HANDLE_KEY}"

    fun beaconProfile(handle: String): String = "beacon/${java.net.URLEncoder.encode(handle, "UTF-8")}"

    /** A22.2 "Your audience" — creator member management (pending requests
     *  + tier-grouped members). Pushed from the Audience Profile Followers
     *  tab "Your audience" row. */
    const val CREATOR_AUDIENCE_MEMBERS = "creator/audience/members"

    /** P1.3 — Broadcast detail full-screen takeover pushed from a tap
     *  on an update card on the Audience Profile. The tapped row's
     *  snapshot + the persona's tier ladder ride across the hop via
     *  [BroadcastDetailSeedCache] (routes can only carry strings). */
    const val BROADCAST_DETAIL = "broadcasts/{$BROADCAST_DETAIL_ID_KEY}"

    fun broadcastDetail(broadcastId: String): String = "broadcasts/${java.net.URLEncoder.encode(broadcastId, "UTF-8")}"

    /** P1.2 — Creator Inbox (standalone DM thread list for creators).
     *  Reached from the You tab Personal section row + Audience Profile
     *  Threads tab "View all messages" CTA + thread row tap. */
    const val CREATOR_INBOX = "creator-inbox"

    /** Ceremonial Mail Compose wizard (T3.7). */
    const val CEREMONIAL_MAIL = "mailbox/compose-letter"

    /**
     * The wizard's registered route: [CEREMONIAL_MAIL], with a person chosen (a letter's Reply, [ceremonialMailTo]), or
     * with the letter the assistant drafted ([ceremonialMailDraft]).
     */
    const val CEREMONIAL_MAIL_ROUTE =
        "$CEREMONIAL_MAIL?${CeremonialMailViewModel.LETTER_TO_USER_KEY}={${CeremonialMailViewModel.LETTER_TO_USER_KEY}}" +
            "&${CeremonialMailViewModel.LETTER_TO_NAME_KEY}={${CeremonialMailViewModel.LETTER_TO_NAME_KEY}}" +
            "&${AIComposerDrafts.KEY}={${AIComposerDrafts.KEY}}"

    /**
     * The letter form with the assistant's [draft] filled in ("Open in Mail" in the Pantopus AI thread): who it is to,
     * the kind of letter and the letter. The draft is kept in memory; only its id is in the route.
     */
    fun ceremonialMailDraft(draft: AIComposerDraft.Letter): String =
        "$CEREMONIAL_MAIL?${AIComposerDrafts.KEY}=${AIComposerDrafts.keep(draft)}"

    /**
     * The steps of sending a card with the assistant's [draft] chosen ("Open the card" in the Pantopus AI thread): the
     * picture, who it is to, the note and the arrival.
     */
    fun mailboxCardsDraft(draft: AIComposerDraft.ChristmasCard): String =
        "mailbox/cards?${AIComposerDrafts.KEY}=${AIComposerDrafts.keep(draft)}"

    /** The letter form with [userId] chosen on its first step (a letter's Reply, to the one who wrote it). */
    fun ceremonialMailTo(
        userId: String,
        name: String,
    ): String =
        "$CEREMONIAL_MAIL?${CeremonialMailViewModel.LETTER_TO_USER_KEY}=${Uri.encode(userId)}" +
            "&${CeremonialMailViewModel.LETTER_TO_NAME_KEY}=${Uri.encode(name)}"

    /** Ceremonial Mail Open reader (T3.8). `:id` is the Mail UUID. */
    const val CEREMONIAL_MAIL_OPEN_ID_KEY = "mailId"
    const val CEREMONIAL_MAIL_OPEN = "mailbox/letter/{$CEREMONIAL_MAIL_OPEN_ID_KEY}"

    fun ceremonialMailOpen(mailId: String): String = "mailbox/letter/${java.net.URLEncoder.encode(mailId, "UTF-8")}"

    /** Privacy Handshake wizard (T3.4). `:handle` is the persona being followed. */
    const val PRIVACY_HANDSHAKE_HANDLE_KEY = "personaHandle"
    const val PRIVACY_HANDSHAKE_PRESELECTED_TIER_KEY = "preselectedTierRank"
    const val PRIVACY_HANDSHAKE =
        "handshake/{$PRIVACY_HANDSHAKE_HANDLE_KEY}?" +
            "$PRIVACY_HANDSHAKE_PRESELECTED_TIER_KEY={$PRIVACY_HANDSHAKE_PRESELECTED_TIER_KEY}"

    fun privacyHandshake(
        handle: String,
        preselectedTierRank: Int? = null,
    ): String {
        val encoded = java.net.URLEncoder.encode(handle, "UTF-8")
        return if (preselectedTierRank != null) {
            "handshake/$encoded?$PRIVACY_HANDSHAKE_PRESELECTED_TIER_KEY=$preselectedTierRank"
        } else {
            "handshake/$encoded"
        }
    }

    /** Token / Accept screen (T3.5). Resolves the token then accepts
     *  via the matching backend route. Mirrors iOS DeepLinkRouter's
     *  `.invite(token)` destination. */
    const val TOKEN_ACCEPT_TOKEN_KEY = "token"
    const val TOKEN_ACCEPT = "invite/{$TOKEN_ACCEPT_TOKEN_KEY}?leaseInvitation={leaseInvitation}"

    fun tokenAccept(
        token: String,
        leaseInvitation: Boolean = false,
    ): String = "invite/${java.net.URLEncoder.encode(token, "UTF-8")}?leaseInvitation=$leaseInvitation"

    /** T6.6c (P26.5) Support Trains list. */
    const val SUPPORT_TRAINS = "support-trains"

    /** P2.6 — Start-a-Support-Train wizard. Pushed by the Support
     *  Trains FAB / empty-state CTA. */
    const val START_SUPPORT_TRAIN = "support-trains/start"

    /** The story a Pantopus AI Support Train card opens the start flow with (optional). */
    const val START_SUPPORT_TRAIN_STORY_KEY = "story"
    const val START_SUPPORT_TRAIN_ROUTE = "$START_SUPPORT_TRAIN?$START_SUPPORT_TRAIN_STORY_KEY={$START_SUPPORT_TRAIN_STORY_KEY}"

    /** P4.6 — Support Trains search. Pushed from the Support Trains list
     *  top-bar search action; reuses the shared SearchListShell. */
    const val SUPPORT_TRAINS_SEARCH = "support-trains/search"

    /** A10.9 (P3.1) Participant-facing Support Train detail. `:id`
     *  is the Support Train UUID. Replaces the previous default of
     *  landing on the organizer review queue; organizers still
     *  reach the queue via the dock-overflow `Manage signups`
     *  action on this screen. Keep in sync with
     *  `SupportTrainDetailViewModel.SUPPORT_TRAIN_ID_KEY`. */
    const val SUPPORT_TRAIN_DETAIL_ID_KEY = "supportTrainDetailId"
    const val SUPPORT_TRAIN_DETAIL = "support-trains/{$SUPPORT_TRAIN_DETAIL_ID_KEY}"

    fun supportTrainDetail(trainId: String): String = "support-trains/${java.net.URLEncoder.encode(trainId, "UTF-8")}"

    /** P3.7 Edit Signup form: a helper's own signup on a train (B1), opened from the train page. The form reads the
     *  train for the signup. Keep in sync with `EditSignupFormViewModel.TRAIN_ID_KEY` / `RESERVATION_ID_KEY`. */
    const val EDIT_SIGNUP_TRAIN_ID_KEY = "supportTrainId"
    const val EDIT_SIGNUP_ID_KEY = "reservationId"
    const val EDIT_SIGNUP = "support-trains/{$EDIT_SIGNUP_TRAIN_ID_KEY}/reservations/{$EDIT_SIGNUP_ID_KEY}/edit"

    fun editSignup(
        trainId: String,
        reservationId: String,
    ): String =
        "support-trains/${java.net.URLEncoder.encode(trainId, "UTF-8")}/reservations/" +
            "${java.net.URLEncoder.encode(reservationId, "UTF-8")}/edit"

    /** P4.3 / A13.13 Manage train (organizer surface). `:id` is the
     *  Support Train UUID. Pushed from the A10.9 detail dock overflow
     *  when the viewer is the organizer and from the
     *  `pantopus://support-trains/:id/manage` deep link. Keep in sync
     *  with `ManageTrainViewModel.TRAIN_ID_KEY`. */
    const val MANAGE_TRAIN_ID_KEY = "supportTrainId"
    const val MANAGE_TRAIN = "support-trains/{$MANAGE_TRAIN_ID_KEY}/manage"

    fun manageTrain(trainId: String): String = "support-trains/${java.net.URLEncoder.encode(trainId, "UTF-8")}/manage"

    /** P1.1 — Admin Review-claims queue. Gated by [SettingsRoute.ReviewClaims]. */
    const val REVIEW_CLAIMS = "admin/review-claims"

    /** P1.1 — Admin Review-claim detail (single claim). Keep in sync with
     *  `ReviewClaimDetailViewModel.CLAIM_ID_KEY`. */
    const val REVIEW_CLAIM_DETAIL_ID_KEY = "claimId"
    const val REVIEW_CLAIM_DETAIL = "admin/review-claims/{$REVIEW_CLAIM_DETAIL_ID_KEY}"

    fun reviewClaimDetail(claimId: String): String = "admin/review-claims/${java.net.URLEncoder.encode(claimId, "UTF-8")}"

    /**
     * Generic placeholder for intents whose destination hasn't been
     * built yet. `label` is URL-encoded into the path and rendered by
     * the placeholder composable.
     */
    const val PLACEHOLDER_LABEL_KEY = "label"
    const val PLACEHOLDER = "_placeholder/generic?$PLACEHOLDER_LABEL_KEY={$PLACEHOLDER_LABEL_KEY}"

    /** Pulse tab (T1.2). Reached from Hub → pillar(.Pulse). */
    const val PULSE_FEED = "feed/pulse"

    /**
     * A03.2 — Beacon Updates feed (`surface=personas`). Reached from the
     * AudienceProfile entry and the `pantopus://beacons` deep link.
     */
    const val BEACONS_FEED = "feed/beacons"

    /**
     * §1A① — "Following": the Beacons the signed-in user follows. Reached
     * from the Audience Profile "Following" entry row.
     */
    const val FOLLOWING = "following"

    /** Gigs feed (T2.3). Reached from Hub → pillar(.Gigs). */
    const val GIGS_FEED = "gigs/feed"

    /** Gig Search (P4.4). Pushed from the Gigs feed search bar. */
    const val GIG_SEARCH = "gigs/search"

    /** Task search and the Marketplace opened on a saved search's words. */
    const val SEARCH_WORDS_KEY = "words"
    const val GIG_SEARCH_ROUTE = "gig-search?$SEARCH_WORDS_KEY={$SEARCH_WORDS_KEY}"

    fun gigSearch(words: String): String = "gig-search?$SEARCH_WORDS_KEY=${Uri.encode(words)}"

    /**
     * S2 — Universal search (All / Tasks / People / Beacons /
     * Businesses / Homes). Pushed from the navigation drawer's "Search"
     * row; gig-only search stays reachable from its Tasks tab and from
     * the Gigs feed search bar.
     */
    const val BEACON_SEARCH = "search/beacons"
    const val UNIVERSAL_SEARCH = "search"
    const val UNIVERSAL_SEARCH_WORDS_KEY = "words"
    const val UNIVERSAL_SEARCH_ROUTE = "$UNIVERSAL_SEARCH?$UNIVERSAL_SEARCH_WORDS_KEY={$UNIVERSAL_SEARCH_WORDS_KEY}"

    /** Search with [words] typed already ("Search people, homes and more" on Order, book & shop). */
    fun universalSearch(words: String): String =
        if (words.isBlank()) UNIVERSAL_SEARCH else "$UNIVERSAL_SEARCH?$UNIVERSAL_SEARCH_WORDS_KEY=${Uri.encode(words)}"

    /** Gig detail target — placeholder until T2.6 Transactional Detail. */
    const val GIG_DETAIL_ID_KEY = "gigId"
    const val GIG_DETAIL = "gigs/{$GIG_DETAIL_ID_KEY}"

    /** Compose gig target — placeholder until the compose flow ships.
     *  A seasonal-checklist "Hire" also passes its Home and item ids. */
    const val COMPOSE_GIG_CATEGORY_KEY = "category"
    const val COMPOSE_GIG_CHECKLIST_HOME_KEY = GigComposeViewModel.CHECKLIST_HOME_KEY
    const val COMPOSE_GIG_CHECKLIST_ITEM_KEY = GigComposeViewModel.CHECKLIST_ITEM_KEY
    const val COMPOSE_GIG_WORDS_KEY = GigComposeViewModel.WORDS_KEY
    const val COMPOSE_GIG =
        "gigs/compose?$COMPOSE_GIG_CATEGORY_KEY={$COMPOSE_GIG_CATEGORY_KEY}" +
            "&$COMPOSE_GIG_CHECKLIST_HOME_KEY={$COMPOSE_GIG_CHECKLIST_HOME_KEY}" +
            "&$COMPOSE_GIG_CHECKLIST_ITEM_KEY={$COMPOSE_GIG_CHECKLIST_ITEM_KEY}" +
            "&$COMPOSE_GIG_WORDS_KEY={$COMPOSE_GIG_WORDS_KEY}" +
            "&${GigComposeViewModel.DRAFT_KEY}={${GigComposeViewModel.DRAFT_KEY}}"

    /** Quick-post V1 single-screen gig form. Hub action chip entry point.
     *  A13.8 P4 — an optional `editGigId` arg turns the same screen into
     *  the owner's gig editor (My Tasks → Edit). */
    const val QUICK_POST_GIG_CATEGORY_KEY = "category"
    const val QUICK_POST_GIG_EDIT_ID_KEY = PostGigV1ViewModel.EDIT_GIG_ID_KEY

    /** Only Insights offers an edit that must stop when an offer or checkout arrives. */
    const val QUICK_POST_GIG_QUIET_KEY = "quiet"
    const val QUICK_POST_GIG =
        "gigs/quick-post?$QUICK_POST_GIG_CATEGORY_KEY={$QUICK_POST_GIG_CATEGORY_KEY}" +
            "&$QUICK_POST_GIG_EDIT_ID_KEY={$QUICK_POST_GIG_EDIT_ID_KEY}" +
            "&$QUICK_POST_GIG_QUIET_KEY={$QUICK_POST_GIG_QUIET_KEY}"

    /** Nearby map opened from the Gigs feed map-toggle — seeded with the
     *  active category so the same filter applies on the map. */
    const val NEARBY_MAP_FOR_GIGS_CATEGORY_KEY = "category"
    const val NEARBY_MAP_FOR_GIGS =
        "gigs/map?$NEARBY_MAP_FOR_GIGS_CATEGORY_KEY={$NEARBY_MAP_FOR_GIGS_CATEGORY_KEY}"

    /** Marketplace tab (T2.5). Reached from Hub → pillar(.Marketplace). */
    const val MARKETPLACE = "marketplace"

    /** Listing detail target — placeholder until T2.6. */
    const val LISTING_DETAIL_ID_KEY = "listingId"
    const val LISTING_DETAIL = "listings/{$LISTING_DETAIL_ID_KEY}"

    /** Per-listing offers panel (T5.3.4). */
    const val LISTING_OFFERS_ID_KEY = "listingId"
    const val LISTING_OFFERS_TITLE_KEY = "listingTitle"
    const val LISTING_OFFERS =
        "listings/{$LISTING_OFFERS_ID_KEY}/offers?$LISTING_OFFERS_TITLE_KEY={$LISTING_OFFERS_TITLE_KEY}"

    /** Build the listing-offers path with an optional title hint. */
    fun listingOffers(
        listingId: String,
        title: String? = null,
    ): String {
        val encodedTitle = java.net.URLEncoder.encode(title ?: "", "UTF-8").replace("+", "%20")
        return "listings/$listingId/offers?$LISTING_OFFERS_TITLE_KEY=$encodedTitle"
    }

    /** Snap & sell — the marketplace listing-compose wizard (P2.3). */
    const val COMPOSE_LISTING = "listings/compose"

    /** P3.3 — Edit an existing listing. Reached from the listing-detail
     *  overflow ("Edit listing") for the owner, or from the listing-
     *  offers panel's "Edit price" affordance (which seeds the optional
     *  `jumpToStep` query param to `Price`). */
    const val EDIT_LISTING_ID_KEY = "editListingId"
    const val EDIT_LISTING_JUMP_TO_STEP_KEY = "editJumpToStep"
    const val EDIT_LISTING =
        "listings/{$EDIT_LISTING_ID_KEY}/edit?$EDIT_LISTING_JUMP_TO_STEP_KEY={$EDIT_LISTING_JUMP_TO_STEP_KEY}"

    /** Build the edit-listing path with an optional jump-to-step. */
    fun editListing(
        listingId: String,
        jumpToStep: String? = null,
    ): String {
        val step = jumpToStep ?: ""
        return "listings/$listingId/edit?$EDIT_LISTING_JUMP_TO_STEP_KEY=$step"
    }

    /** T6.3f / P14 — My listings (seller's tabbed roster). */
    const val MY_LISTINGS = "listings/me"

    /** T6.3f / P14 — My businesses (owner / staff roster). */
    const val MY_BUSINESSES = "businesses/me"

    /** Invoice detail (T2.6 ContentDetailShell · invoice variant). */
    const val INVOICE_DETAIL_ID_KEY = "invoiceId"
    const val INVOICE_DETAIL =
        "invoices/{$INVOICE_DETAIL_ID_KEY}?${InvoiceDetailViewModel.COUPON_KEY}={${InvoiceDetailViewModel.COUPON_KEY}}" +
            "&${InvoiceDetailViewModel.COUPON_OFFER_KEY}={${InvoiceDetailViewModel.COUPON_OFFER_KEY}}"

    /** Chat conversation (T2.2). Reached from Inbox → row tap. */
    const val CHAT_KIND_KEY = "kind"
    const val CHAT_ID_KEY = "id"
    const val CHAT_NAME_KEY = "name"
    const val CHAT_INITIALS_KEY = "initials"
    const val CHAT_AVATAR_KEY = "avatar"
    const val CHAT_VERIFIED_KEY = "verified"
    const val CHAT_IDENTITY_KEY = "identity"
    const val CHAT_LOCALITY_KEY = "locality"
    const val CHAT_ONLINE_KEY = "online"
    const val CHAT_TIER_NAME_KEY = "tierName"
    const val CHAT_TIER_RANK_KEY = "tierRank"
    const val CHAT_TOPIC_TYPE_KEY = "topicType"
    const val CHAT_TOPIC_REF_ID_KEY = "topicRefId"
    const val CHAT_TOPIC_TITLE_KEY = "topicTitle"

    /** A15 `.ctx-strip` — backing gig id for gig rooms (empty otherwise). */
    const val CHAT_GIG_ID_KEY = "gigId"

    /** P4.3 — message id to scroll to on open (Chat Search deep-link).
     *  Empty for normal opens, which land on the latest message. */
    const val CHAT_SCROLL_TO_KEY = "scrollTo"

    /** The room a chat link named when it opened as a person thread, so the
     *  link's arrival still completes (empty for every other open). */
    const val CHAT_ARRIVAL_ROOM_KEY = "arrivalRoom"
    const val CHAT_BUSINESS_ID_KEY = "asBusinessUserId"

    /** Ask Pantopus: the screen the assistant thread was opened from ([AIScreenContext.encode]; empty otherwise). */
    const val CHAT_AI_CONTEXT_KEY = "aiContext"

    /** A brief's or nudge's notification id: the assistant thread opens at its message (empty otherwise). */
    const val CHAT_AI_NUDGE_KEY = "aiNudge"

    /** The conversation that brief or nudge was added to: the assistant thread opens and continues it (empty otherwise). */
    const val CHAT_AI_CONVERSATION_KEY = "aiConversation"

    /** A launcher shortcut's fixed key: `starter:<key>` or `compose:<key>` (AI assistant phase 3 §8.4; empty otherwise). */
    const val CHAT_AI_OPENING_KEY = "aiOpening"

    /** Today's sky shared into the thread: the file's name in the share folder ([skyShareFile]). */
    const val CHAT_SHARE_KEY = "share"

    /** Words put in the thread's message box, unsent ("Ask for a quote", Wave C; empty otherwise). */
    const val CHAT_DRAFT_KEY = "draft"

    /** Pay & Wallet's Pay or Request (nav simplification): `pay` or `request` opens that money sheet once (empty otherwise). */
    const val CHAT_MONEY_KEY = "money"
    const val CHAT_CONVERSATION =
        "chat/{$CHAT_KIND_KEY}/{$CHAT_ID_KEY}?" +
            "$CHAT_NAME_KEY={$CHAT_NAME_KEY}" +
            "&$CHAT_INITIALS_KEY={$CHAT_INITIALS_KEY}" +
            "&$CHAT_AVATAR_KEY={$CHAT_AVATAR_KEY}" +
            "&$CHAT_VERIFIED_KEY={$CHAT_VERIFIED_KEY}" +
            "&$CHAT_IDENTITY_KEY={$CHAT_IDENTITY_KEY}" +
            "&$CHAT_LOCALITY_KEY={$CHAT_LOCALITY_KEY}" +
            "&$CHAT_ONLINE_KEY={$CHAT_ONLINE_KEY}" +
            "&$CHAT_TIER_NAME_KEY={$CHAT_TIER_NAME_KEY}" +
            "&$CHAT_TIER_RANK_KEY={$CHAT_TIER_RANK_KEY}" +
            "&$CHAT_SCROLL_TO_KEY={$CHAT_SCROLL_TO_KEY}" +
            "&$CHAT_TOPIC_TYPE_KEY={$CHAT_TOPIC_TYPE_KEY}" +
            "&$CHAT_TOPIC_REF_ID_KEY={$CHAT_TOPIC_REF_ID_KEY}" +
            "&$CHAT_TOPIC_TITLE_KEY={$CHAT_TOPIC_TITLE_KEY}" +
            "&$CHAT_GIG_ID_KEY={$CHAT_GIG_ID_KEY}" +
            "&$CHAT_ARRIVAL_ROOM_KEY={$CHAT_ARRIVAL_ROOM_KEY}" +
            "&$CHAT_BUSINESS_ID_KEY={$CHAT_BUSINESS_ID_KEY}" +
            "&$CHAT_AI_CONTEXT_KEY={$CHAT_AI_CONTEXT_KEY}" +
            "&$CHAT_AI_NUDGE_KEY={$CHAT_AI_NUDGE_KEY}" +
            "&$CHAT_AI_CONVERSATION_KEY={$CHAT_AI_CONVERSATION_KEY}" +
            "&$CHAT_AI_OPENING_KEY={$CHAT_AI_OPENING_KEY}" +
            "&$CHAT_SHARE_KEY={$CHAT_SHARE_KEY}" +
            "&$CHAT_DRAFT_KEY={$CHAT_DRAFT_KEY}" +
            "&$CHAT_MONEY_KEY={$CHAT_MONEY_KEY}"

    /** New message contact picker (T6.6b P25). Reached from Chat list
     *  compose button + empty-state CTA. */
    const val NEW_MESSAGE = "chat/new"

    /** Starting a group chat, from New message (`group_chats`). */
    const val NEW_GROUP = "chat/group/new"

    /**
     * The same picker for Pay & Wallet's Pay or Request (nav simplification spec 2.3): the person picked opens in their
     * chat with that money sheet open ([CHAT_MONEY_KEY]).
     */
    const val NEW_MESSAGE_MONEY_KEY = "money"
    const val NEW_MESSAGE_MONEY = "chat/new/money?$NEW_MESSAGE_MONEY_KEY={$NEW_MESSAGE_MONEY_KEY}"

    fun newMessageMoney(mode: String): String = "chat/new/money?$NEW_MESSAGE_MONEY_KEY=$mode"

    /** The same picker for Today's "Send in a chat", with recent group chats too; the picture's file name rides along. */
    const val NEW_MESSAGE_SHARE_FILE_KEY = "file"
    const val NEW_MESSAGE_SHARE = "chat/new/share?$NEW_MESSAGE_SHARE_FILE_KEY={$NEW_MESSAGE_SHARE_FILE_KEY}"

    /** P4.3 — Chat Search. Reached from the Chat list search bar. */
    const val CHAT_SEARCH = "chat/search"

    /** Compose post target — placeholder until the compose flow ships. */
    const val COMPOSE_INTENT_KEY = "intent"

    /** Optional Sports-lane starter prompt seeded into the draft body. */
    const val COMPOSE_BODY_KEY = "prefillBody"

    /** Optional headline seeded into the draft (a Pantopus AI post draft's title). */
    const val COMPOSE_TITLE_KEY = "prefillTitle"

    /** A Pantopus AI post draft's type and other fields ([PulseComposeDraftFields.encode]; empty otherwise). */
    const val COMPOSE_DRAFT_FIELDS_KEY = PulseComposeViewModel.PREFILL_DRAFT_FIELDS_KEY

    /** Today's sky, shared from under the sun card: the file's name in the share folder ([skyShareFile]). */
    const val COMPOSE_ATTACHMENT_KEY = "attachment"

    /** "Repost with your words": the id of the post the new post quotes ([quotePost]; empty otherwise). */
    const val COMPOSE_QUOTE_KEY = PulseComposeViewModel.QUOTED_POST_KEY
    const val COMPOSE_POST =
        "feed/compose?$COMPOSE_INTENT_KEY={$COMPOSE_INTENT_KEY}&$COMPOSE_BODY_KEY={$COMPOSE_BODY_KEY}" +
            "&$COMPOSE_TITLE_KEY={$COMPOSE_TITLE_KEY}&$COMPOSE_DRAFT_FIELDS_KEY={$COMPOSE_DRAFT_FIELDS_KEY}" +
            "&$COMPOSE_ATTACHMENT_KEY={$COMPOSE_ATTACHMENT_KEY}&$COMPOSE_QUOTE_KEY={$COMPOSE_QUOTE_KEY}&$MADE_FROM_KEY={$MADE_FROM_KEY}"

    /** The composer opened from the new Pulse's +: Pulse then shows the new post first, and says where it went. */
    fun composePostFromPulse(): String = "${composePost(PulseIntent.All.key)}&$MADE_FROM_KEY=$MADE_FROM_PULSE"

    /** "Post" in Create or ask, a search or My posts: on the words while the new Pulse is on ([newPulse]), else the older steps. */
    fun newPost(newPulse: Boolean): String = composePost(PulseIntent.All.key) + if (newPulse) "&$MADE_FROM_KEY=$MADE_ON_WORDS" else ""

    /** The composer opened by "Repost with your words", with [postId] quoted under the text box. */
    fun quotePost(postId: String): String = "${composePost(PulseIntent.All.key)}&$COMPOSE_QUOTE_KEY=${Uri.encode(postId)}"

    /** P3.5 — Edit an existing Pulse post. Re-uses the compose flow. */
    const val EDIT_POST_POST_ID_KEY = "postId"
    const val EDIT_POST = "feed/edit/{$EDIT_POST_POST_ID_KEY}"

    /** Debug-only route reached via 5-tap easter egg on the Place tab's root (top-left corner). */
    const val TOKEN_GALLERY = "_debug/token-gallery"

    /** Build the concrete path for a home dashboard. */
    fun homeDashboard(id: String): String = "homes/$id"

    /** Build the concrete path for the Bills list. */
    fun homeBills(homeId: String): String = "homes/$homeId/bills"

    /** Build the concrete path for a Bill detail. */
    fun billDetail(
        homeId: String,
        billId: String,
    ): String = "homes/$homeId/bills/$billId"

    /** Build the concrete path for the Add Bill wizard. */
    fun addBill(homeId: String): String = "homes/$homeId/bills/new"

    /** Build the concrete path for the Edit Bill wizard. */
    fun editBill(
        homeId: String,
        billId: String,
    ): String = "homes/$homeId/bills/$billId/edit"

    /** Build the concrete path for a mailbox item detail; a card from the list carries the cards waiting after it. */
    fun mailboxItemDetail(
        id: String,
        nextCards: List<String> = emptyList(),
    ): String {
        if (nextCards.isEmpty()) return "mailbox/item/$id"
        return "mailbox/item/$id?$MAILBOX_NEXT_CARDS_KEY=${Uri.encode(nextCards.joinToString(","))}"
    }

    fun mailboxSentCard(id: String): String = "mailbox/sent/$id"

    /** The steps of sending a card, with [design] chosen when there is one. */
    fun mailboxCards(design: String?): String =
        if (design == null) "mailbox/cards" else "mailbox/cards?${SendCardViewModel.SEND_CARD_DESIGN_KEY}=$design"

    /** "Send this card to someone else" from Sent (plan Part 6): Who it's for, then straight to the note, this picture kept. */
    fun mailboxCardsAgain(design: String): String =
        "mailbox/cards?${SendCardViewModel.SEND_CARD_DESIGN_KEY}=${Uri.encode(design)}&$SEND_CARD_SAME_PICTURE_KEY=true"

    /** The steps of sending a card to this person, from Pick a card ("Send Hazel a card"). */
    fun mailboxCardsTo(
        userId: String,
        name: String,
        /** Opens Pick a card on this shelf ("Send a thank-you card": the thank-you shelf, cards-next Wave 5). */
        shelf: String? = null,
    ): String =
        "mailbox/cards?${SendCardViewModel.SEND_CARD_TO_USER_KEY}=${java.net.URLEncoder.encode(userId, "UTF-8")}" +
            "&${SendCardViewModel.SEND_CARD_TO_NAME_KEY}=${java.net.URLEncoder.encode(name, "UTF-8").replace("+", "%20")}" +
            shelf?.let { "&${SendCardViewModel.SEND_CARD_SHELF_KEY}=${Uri.encode(it)}" }.orEmpty()

    /** Build the concrete path for a public profile, preserving an optional `?tab=` (e.g. `work`). */
    fun publicProfile(
        id: String,
        tab: String? = null,
    ): String =
        if (tab.isNullOrBlank()) {
            "users/$id"
        } else {
            "users/$id?$PUBLIC_PROFILE_TAB_KEY=${Uri.encode(tab)}"
        }

    /** A Pulse card's author: a person's profile, or a business's page (`/business/:key`, as the post page opens it). */
    fun pulseAuthor(link: PulseAuthorLink): String =
        when (link) {
            is PulseAuthorLink.Person -> publicProfile(link.userId)
            is PulseAuthorLink.Business -> businessProfile(link.businessId)
        }

    /** Build the concrete path for a Pulse post detail. */
    fun pulsePost(id: String): String = "posts/$id"

    /** A post's page opened to reply: its reply box is ready to type in. */
    fun pulsePostReply(id: String): String = "posts/$id?reply=true"

    /**
     * Build the invite-owner path. `email` is forwarded so the form
     * can reject self-invites; pass `""` when unknown.
     */
    fun inviteOwner(
        homeId: String,
        currentEmail: String,
    ): String = "homes/$homeId/invite?email=${java.net.URLEncoder.encode(currentEmail, "UTF-8")}"

    /** Build the disambiguate-mail path. */
    fun disambiguateMail(mailId: String): String = "mailbox/disambiguate/$mailId"

    /** Build the claim-ownership wizard path. */
    fun claimOwnership(homeId: String): String = "homes/$homeId/claim"

    /**
     * Build the residency-verification path — the same wizard driven by
     * `verificationType=residency`, which sends `claim_type: 'resident'`
     * and offers the lease / utility-bill / tax-bill document set.
     */
    fun verifyResidency(homeId: String): String = "homes/$homeId/verify-residency"

    fun homeResidency(homeId: String): String = "homes/$homeId/residency"

    /** Build the per-home issue-tracker path. */
    fun homeIssues(homeId: String): String = "homes/$homeId/issues"

    /** Build the verify-landlord wizard path. */
    fun verifyLandlord(homeId: String): String = "homes/$homeId/verify-landlord"

    /** Build the postcard verification standalone path. */
    fun postcardVerification(homeId: String): String = "homes/$homeId/verify-postcard"

    /** Build the generic placeholder path with an encoded label. */
    // `%20`, not URLEncoder's `+`: Navigation decodes the query value
    // literally, so "Edit dates" showed as "Edit+dates".
    fun placeholder(label: String): String =
        "_placeholder/generic?$PLACEHOLDER_LABEL_KEY=${java.net.URLEncoder.encode(label, "UTF-8").replace("+", "%20")}"

    /** Build the compose-post path with the pre-fill intent encoded. */
    // `%20`, not URLEncoder's `+`: Navigation decodes the query value literally,
    // so a prefilled "Lost cat" showed as "Lost+cat".
    fun composePost(
        intent: String,
        prefillBody: String = "",
        prefillTitle: String = "",
        draftFields: PulseComposeDraftFields? = null,
        attachment: String = "",
    ): String =
        "feed/compose?$COMPOSE_INTENT_KEY=${java.net.URLEncoder.encode(intent, "UTF-8").replace("+", "%20")}" +
            "&$COMPOSE_BODY_KEY=${java.net.URLEncoder.encode(prefillBody, "UTF-8").replace("+", "%20")}" +
            "&$COMPOSE_TITLE_KEY=${java.net.URLEncoder.encode(prefillTitle, "UTF-8").replace("+", "%20")}" +
            draftFields?.let { "&$COMPOSE_DRAFT_FIELDS_KEY=${java.net.URLEncoder.encode(it.encode(), "UTF-8").replace("+", "%20")}" }
                .orEmpty() +
            "&$COMPOSE_ATTACHMENT_KEY=${java.net.URLEncoder.encode(attachment, "UTF-8").replace("+", "%20")}"

    /** Today's "Send in a chat": the New Message picker, with the picture's file name. */
    fun newMessageShare(file: String): String =
        "chat/new/share?$NEW_MESSAGE_SHARE_FILE_KEY=${java.net.URLEncoder.encode(file, "UTF-8").replace("+", "%20")}"

    /** "Share with a plan": the person's plans, to send a shared photo, video or words to one's chat. */
    const val SHARE_IN_PLANS = "sharein/plans?$NEW_MESSAGE_SHARE_FILE_KEY={$NEW_MESSAGE_SHARE_FILE_KEY}"

    fun shareInPlans(file: String): String =
        "sharein/plans?$NEW_MESSAGE_SHARE_FILE_KEY=${java.net.URLEncoder.encode(file, "UTF-8").replace("+", "%20")}"

    /**
     * Where a share from another app's share sheet opens ([ShareInRequest]): the Moments composer with its photos and
     * videos (Pulse's card too while "Pulse, reinvented" is on, where Moments are made from Pulse), the Pulse composer
     * with the first one attached and the words written, a chat (the one named, else the picker) or one of the
     * person's plans' chats with the first one, or the words, waiting in its composer, or the Christmas card flow,
     * where the first photo waits for "Write on the back" ([ShareInCardPhoto]). Null when that place is off now.
     */
    fun shareIn(
        context: android.content.Context,
        shared: ShareInRequest,
        places: ShareInPlaces,
    ): String? {
        val toComposer =
            shared.destination == ShareInDestination.Moments ||
                (shared.destination == ShareInDestination.Pulse && places.pulseReinvented && shared.files.isNotEmpty())
        return when {
            toComposer -> MomentsRoutes.composeShared(shared.files).takeIf { places.moments && shared.files.isNotEmpty() }
            shared.destination == ShareInDestination.Pulse ->
                composePost(PulseIntent.All.key, prefillBody = shared.text, attachment = shared.files.firstOrNull().orEmpty())
            shared.destination == ShareInDestination.Mail -> {
                val photo = shared.files.firstOrNull()?.takeIf { places.cards } ?: return null
                ShareInCardPhoto.leave(photo)
                mailboxCards(design = null)
            }
            shared.destination == ShareInDestination.Plans -> shared.chatFile(context)?.takeIf { places.plans }?.let(::shareInPlans)
            else -> {
                val file = shared.chatFile(context) ?: return null
                val chat = shared.chat ?: return newMessageShare(file)
                val initials = chat.name.split(' ').filter { it.isNotBlank() }.take(2).joinToString("") { it.take(1).uppercase() }
                val thread =
                    if (chat.kind == "room") {
                        chatConversationRoom(roomId = chat.id, displayName = chat.name, initials = initials, verified = false)
                    } else {
                        chatConversationFromPicker(chat.id, chat.name, initials, verified = false, locality = null)
                    }
                withShare(thread, file)
            }
        }
    }

    /** A thread opened with Today's sky waiting in its composer ([CHAT_SHARE_KEY]). */
    fun withShare(
        route: String,
        file: String,
    ): String = "$route&$CHAT_SHARE_KEY=${java.net.URLEncoder.encode(file, "UTF-8").replace("+", "%20")}"

    /** Build the start-a-Support-Train path with a story to start from. */
    fun startSupportTrain(story: String): String =
        if (story.isBlank()) {
            START_SUPPORT_TRAIN
        } else {
            "$START_SUPPORT_TRAIN?$START_SUPPORT_TRAIN_STORY_KEY=${java.net.URLEncoder.encode(story, "UTF-8").replace("+", "%20")}"
        }

    /** Build the edit-post path. The VM reads `postId` via SavedStateHandle. */
    fun editPost(postId: String): String = "feed/edit/${java.net.URLEncoder.encode(postId, "UTF-8")}"

    /** Build the gig-detail path. */
    fun gigDetail(gigId: String): String = "gigs/$gigId"

    /** Build the compose-gig path with the active category pre-fill. */
    fun composeGig(category: String): String = "gigs/compose?$COMPOSE_GIG_CATEGORY_KEY=${words(category)}"

    /** The composer with a saved draft, where it was left. */
    fun composeGigDraft(draftId: String): String = composeGig(GigsCategory.All.key) + "&${GigComposeViewModel.DRAFT_KEY}=$draftId"

    /** The composer with [words] to start from ("Post a task" on a request that found nobody). */
    fun composeGigFrom(words: String): String =
        composeGig(GigsCategory.All.key) + "&$COMPOSE_GIG_WORDS_KEY=${java.net.URLEncoder.encode(words, "UTF-8").replace("+", "%20")}"

    /** A seasonal-checklist "Hire": the category pre-fill plus the item to link the posted task to. */
    fun composeChecklistHire(
        category: String,
        link: GigChecklistLink,
    ): String = composeGig(category) + "&$COMPOSE_GIG_CHECKLIST_HOME_KEY=${link.homeId}&$COMPOSE_GIG_CHECKLIST_ITEM_KEY=${link.itemId}"

    fun quickPostGig(category: String): String = "gigs/quick-post?$QUICK_POST_GIG_CATEGORY_KEY=${words(category)}"

    /** P4 — open the quick-post V1 screen as the owner's gig editor. */
    fun editGig(
        gigId: String,
        quiet: Boolean = false,
    ): String =
        "gigs/quick-post?$QUICK_POST_GIG_EDIT_ID_KEY=${java.net.URLEncoder.encode(gigId, "UTF-8")}" +
            if (quiet) "&$QUICK_POST_GIG_QUIET_KEY=true" else ""

    /** @deprecated Legacy path — resolves to [tasksMap]. */
    fun nearbyMapForGigs(category: String): String = tasksMap(category)

    /** Build the Tasks-map path with the active category seed. */
    fun tasksMap(category: String): String = "tasks/map?$TASKS_MAP_CATEGORY_KEY=${words(category)}"

    /** Build the listing-detail path. */
    fun listingDetail(listingId: String): String = "listings/$listingId"

    /** Build the invoice-detail path. */
    fun invoiceDetail(invoiceId: String): String = "invoices/$invoiceId"

    /** Wave E: the invoice checkout with a clipped mail coupon ([redemptionId], from the offer [deliveryId]) attached. */
    fun invoiceDetailWithCoupon(
        invoiceId: String,
        redemptionId: String,
        deliveryId: String,
    ): String =
        "invoices/$invoiceId?${InvoiceDetailViewModel.COUPON_KEY}=${Uri.encode(redemptionId)}" +
            "&${InvoiceDetailViewModel.COUPON_OFFER_KEY}=${Uri.encode(deliveryId)}"

    /** Build the chat-conversation path with all header context encoded.
     *  Navigation decodes URI escapes, not form encoding: spaces must be
     *  `%20`, while literal plus signs remain encoded as `%2B`. */
    fun chatConversation(row: ConversationRowContent): String {
        val kind =
            when (row.variant) {
                ConversationRowVariant.AiAssistant -> "ai"
                is ConversationRowVariant.Group -> "room"
                ConversationRowVariant.Dm -> "person"
            }
        val identity =
            when {
                row.isBusiness || row.identityChip == ConversationIdentityChip.Business -> "business"
                row.identityChip == ConversationIdentityChip.Home -> "home"
                else -> ""
            }

        fun enc(value: String) = java.net.URLEncoder.encode(value, "UTF-8").replace("+", "%20")
        return "chat/$kind/${enc(row.id)}?" +
            "$CHAT_NAME_KEY=${enc(row.displayName)}" +
            "&$CHAT_INITIALS_KEY=${enc(row.initials)}" +
            "&$CHAT_AVATAR_KEY=${enc(row.avatarUrl.orEmpty())}" +
            "&$CHAT_VERIFIED_KEY=${row.verified}" +
            "&$CHAT_IDENTITY_KEY=${enc(identity)}" +
            "&$CHAT_LOCALITY_KEY=" +
            "&$CHAT_ONLINE_KEY=false" +
            "&$CHAT_TIER_NAME_KEY=" +
            "&$CHAT_TIER_RANK_KEY=" +
            "&$CHAT_SCROLL_TO_KEY=" +
            "&$CHAT_TOPIC_TYPE_KEY=" +
            "&$CHAT_TOPIC_REF_ID_KEY=" +
            "&$CHAT_TOPIC_TITLE_KEY=" +
            "&$CHAT_GIG_ID_KEY=${enc(row.gigId ?: "")}"
    }

    /**
     * Ask Pantopus from a screen: the assistant thread (the one the Messages row opens) with that screen's
     * context and starter prompts, nothing sent yet (AI assistant phase 1 contract, section 7).
     */
    fun askPantopus(context: AIScreenContext): String {
        fun enc(value: String) = java.net.URLEncoder.encode(value, "UTF-8").replace("+", "%20")
        return "chat/ai/ai_assistant?$CHAT_NAME_KEY=${enc("Pantopus AI")}&$CHAT_INITIALS_KEY=AI" +
            "&$CHAT_AI_CONTEXT_KEY=${enc(context.encode())}"
    }

    /**
     * `pantopus://assistant` (AI assistant phase 2 contract §8.2): the assistant thread, in [conversationId] when the
     * link names one, at the brief or nudge [nudgeId] names when there is one. A launcher shortcut (phase 3 §8.4) adds
     * the screen the thread is about ([context]) and its fixed key ([opening]).
     */
    fun assistantThread(
        nudgeId: String?,
        conversationId: String?,
        context: AIScreenContext? = null,
        opening: String? = null,
    ): String {
        fun enc(value: String) = java.net.URLEncoder.encode(value, "UTF-8").replace("+", "%20")
        return "chat/ai/ai_assistant?$CHAT_NAME_KEY=${enc("Pantopus AI")}&$CHAT_INITIALS_KEY=AI" +
            "&$CHAT_AI_NUDGE_KEY=${enc(nudgeId.orEmpty())}&$CHAT_AI_CONVERSATION_KEY=${enc(conversationId.orEmpty())}" +
            "&$CHAT_AI_CONTEXT_KEY=${enc(context?.encode().orEmpty())}&$CHAT_AI_OPENING_KEY=${enc(opening.orEmpty())}"
    }

    // A Creator Inbox row no longer builds a generic-chat path. Persona DMs
    // are addressed by thread id (`personaDmThread`) because the DM
    // serializer emits no user_id for either party — the previous
    // `counterpartyUserId ?: row.id` fallback pushed a thread/membership id
    // into chat as if it were a user id.

    /** Build the chat-conversation path for a New Message picker
     *  selection. The picker emits `userId / displayName / initials /
     *  verified / locality`; we route to person mode and surface the
     *  empty "Say hi" state on first paint. */
    fun chatConversationFromPicker(
        userId: String,
        displayName: String,
        initials: String,
        verified: Boolean,
        locality: String?,
        topicType: String? = null,
        topicRefId: String? = null,
        topicTitle: String? = null,
    ): String {
        fun enc(value: String) = java.net.URLEncoder.encode(value, "UTF-8").replace("+", "%20")
        return "chat/person/${enc(userId)}?" +
            "$CHAT_NAME_KEY=${enc(displayName)}" +
            "&$CHAT_INITIALS_KEY=${enc(initials)}" +
            "&$CHAT_VERIFIED_KEY=$verified" +
            "&$CHAT_IDENTITY_KEY=" +
            "&$CHAT_LOCALITY_KEY=${enc(locality ?: "")}" +
            "&$CHAT_ONLINE_KEY=false" +
            "&$CHAT_TIER_NAME_KEY=" +
            "&$CHAT_TIER_RANK_KEY=" +
            "&$CHAT_SCROLL_TO_KEY=" +
            "&$CHAT_TOPIC_TYPE_KEY=${enc(topicType ?: "")}" +
            "&$CHAT_TOPIC_REF_ID_KEY=${enc(topicRefId ?: "")}" +
            "&$CHAT_TOPIC_TITLE_KEY=${enc(topicTitle ?: "")}"
    }

    /** Keeps an already-fetched photo when a profile or link opens a person thread. */
    fun withAvatar(
        route: String,
        avatarUrl: String?,
    ): String {
        if (avatarUrl.isNullOrBlank()) return route
        val encoded = java.net.URLEncoder.encode(avatarUrl, "UTF-8").replace("+", "%20")
        return "$route&$CHAT_AVATAR_KEY=$encoded"
    }

    /** Adds the linked room id to a person-thread route (see [CHAT_ARRIVAL_ROOM_KEY]). */
    fun withArrivalRoom(
        route: String,
        roomId: String,
    ): String = "$route&$CHAT_ARRIVAL_ROOM_KEY=${java.net.URLEncoder.encode(roomId, "UTF-8").replace("+", "%20")}"

    /** Build the chat-conversation path for a gig-scoped room. */
    fun chatConversationRoom(
        roomId: String,
        displayName: String,
        initials: String,
        verified: Boolean,
        asBusinessUserId: String? = null,
        /** The message to open at. */
        scrollToMessageId: String? = null,
    ): String {
        fun enc(value: String) = java.net.URLEncoder.encode(value, "UTF-8").replace("+", "%20")
        return "chat/room/${enc(roomId)}?" +
            "$CHAT_NAME_KEY=${enc(displayName)}" +
            "&$CHAT_INITIALS_KEY=${enc(initials)}" +
            "&$CHAT_VERIFIED_KEY=$verified" +
            "&$CHAT_IDENTITY_KEY=" +
            "&$CHAT_LOCALITY_KEY=" +
            "&$CHAT_ONLINE_KEY=false" +
            "&$CHAT_TIER_NAME_KEY=" +
            "&$CHAT_TIER_RANK_KEY=" +
            "&$CHAT_SCROLL_TO_KEY=${enc(scrollToMessageId.orEmpty())}" +
            "&$CHAT_TOPIC_TYPE_KEY=" +
            "&$CHAT_TOPIC_REF_ID_KEY=" +
            "&$CHAT_TOPIC_TITLE_KEY=" +
            "&$CHAT_BUSINESS_ID_KEY=${enc(asBusinessUserId.orEmpty())}"
    }

    /** A customer's chat with a business, from its page; "Ask for a quote" puts words in its box ([CHAT_DRAFT_KEY]). */
    fun businessChat(chat: GigOpenChatEvent): String =
        withDraft(chatConversationRoom(chat.roomId, chat.displayName, chat.initials, chat.verified), chat.draftText)

    /** A chat route with [draft] put in its message box, unsent ([CHAT_DRAFT_KEY]); the route as it is without one. */
    fun withDraft(
        route: String,
        draft: String?,
    ): String {
        val words = draft?.takeIf { it.isNotBlank() } ?: return route
        return "$route&$CHAT_DRAFT_KEY=${java.net.URLEncoder.encode(words, "UTF-8").replace("+", "%20")}"
    }

    /** Build the chat-conversation path for a Chat Search result. Carries
     *  the matched message id so the conversation opens scrolled to it
     *  (empty for name-only matches → opens at the latest message). */
    fun chatSearchConversation(result: ChatSearchResult): String {
        val kind =
            when (result.kind) {
                ChatSearchResultKind.Group -> "room"
                ChatSearchResultKind.Dm -> "person"
            }
        val identity =
            when (result.identityChip) {
                ConversationIdentityChip.Business -> "business"
                ConversationIdentityChip.Home -> "home"
                null -> ""
            }

        fun enc(value: String) = java.net.URLEncoder.encode(value, "UTF-8").replace("+", "%20")
        return "chat/$kind/${enc(result.conversationId)}?" +
            "$CHAT_NAME_KEY=${enc(result.displayName)}" +
            "&$CHAT_INITIALS_KEY=${enc(result.initials)}" +
            "&$CHAT_VERIFIED_KEY=${result.verified}" +
            "&$CHAT_IDENTITY_KEY=${enc(identity)}" +
            "&$CHAT_LOCALITY_KEY=" +
            "&$CHAT_ONLINE_KEY=false" +
            "&$CHAT_TIER_NAME_KEY=" +
            "&$CHAT_TIER_RANK_KEY=" +
            "&$CHAT_SCROLL_TO_KEY=${enc(result.matchedMessageId ?: "")}" +
            "&$CHAT_TOPIC_TYPE_KEY=" +
            "&$CHAT_TOPIC_REF_ID_KEY=" +
            "&$CHAT_TOPIC_TITLE_KEY="
    }

    // ---- Wave A bootstrap placeholders ------------------------------------
    // Routes pre-staged so every Wave A screen lands its navigation in one PR
    // without colliding on this file. Each is wired to NotYetAvailableView in
    // the NavHost below; when an A.x screen ships, swap that one composable
    // body for the real screen (the route + builder here are already correct).

    /**
     * A10.3 — Full "Today" briefing (weather, air, daylight, signals).
     *
     * `briefingDeliveryId` / `briefingKind` are non-empty only when opened
     * from a Morning/Evening Briefing push, whose metadata carries
     * `briefing_delivery_id` + `briefing_kind`. With an id the screen resolves
     * that stored delivery (`GET /api/hub/briefings/:id`) instead of showing
     * only the live `/api/hub/today` snapshot.
     */
    const val TODAY_DETAIL =
        "hub/today/detail?briefingDeliveryId={briefingDeliveryId}&briefingKind={briefingKind}"

    fun todayDetail(
        briefingDeliveryId: String? = null,
        briefingKind: String? = null,
    ): String =
        "hub/today/detail?briefingDeliveryId=${Uri.encode(briefingDeliveryId.orEmpty())}" +
            "&briefingKind=${Uri.encode(briefingKind.orEmpty())}"

    /** A10.10 — Wallet (earnings-side surface). Reached from the
     *  Settings → "Payments & payouts" row and the
     *  `pantopus://wallet` deep link. */
    const val WALLET = "wallet"

    /** Pay & Wallet with one of its buttons pressed ("pay", "scan"), asked for by a search. */
    const val WALLET_ASK_KEY = "ask"
    const val WALLET_ASK = "wallet/open/{$WALLET_ASK_KEY}"

    fun walletAsk(ask: String): String = "wallet/open/$ask"

    /** A person's own insights (`GET /api/insights/<path>`), by that path: "post/<id>", "money?period=month". */
    const val INSIGHTS = "insights?${InsightsViewModel.PATH_KEY}={${InsightsViewModel.PATH_KEY}}"

    fun insights(path: String): String = "insights?${InsightsViewModel.PATH_KEY}=${Uri.encode(path)}"

    /** WS5.1 — full wallet transaction history. */
    const val WALLET_ACTIVITY = "wallet/activity"

    /** Invoices businesses sent you (`GET api/businesses/invoices/received`), from the Wallet's Invoices row. */
    const val RECEIVED_INVOICES = "wallet/invoices"

    /** WS5.3 — GDPR data-export request (mailto until backend job ships). */
    const val SETTINGS_DATA_EXPORT = "settings/data-export"

    /** Settings → Privacy → What Pantopus remembers (AI assistant phase 3 contract §5.7). */
    const val SETTINGS_MEMORY = "settings/memory"

    /** Settings → Privacy → What Pantopus does for you (AI assistant phase 3 contract §18.5). */
    const val SETTINGS_RULES = TakenCarePages.LIST

    /** "Ways I can help" (Track A 2B): the person's own private helping settings. */
    const val SETTINGS_WAYS_I_CAN_HELP = "settings/ways-i-can-help"

    /** Settings → This phone → Storage & data (Instant Screens contract §7). */
    const val SETTINGS_STORAGE = "settings/storage"
    const val PROPERTY_DETAILS_HOME_ID_KEY = "homeId"
    const val PROPERTY_DETAILS = "homes/{$PROPERTY_DETAILS_HOME_ID_KEY}/property"

    fun propertyDetails(homeId: String): String = "homes/$homeId/property"

    /** A.3 — Add a guest to a home. */
    const val ADD_GUEST_HOME_ID_KEY = "homeId"
    const val ADD_GUEST = "homes/{$ADD_GUEST_HOME_ID_KEY}/guests/new"

    fun addGuest(homeId: String): String = "homes/$homeId/guests/new"

    /** A13.6 — Guest-pass manager for a home (Active / Past + revoke).
     *  Pushed from Home settings → "Invite link"; its FAB opens
     *  [ADD_GUEST]. */
    const val GUEST_PASSES_HOME_ID_KEY = "homeId"
    const val GUEST_PASSES = "homes/{$GUEST_PASSES_HOME_ID_KEY}/guests"

    fun guestPasses(homeId: String): String = "homes/$homeId/guests"

    /** A13.4 — Transfer Ownership form. Pushed from the Owners list
     *  "Transfer" action and from `pantopus://homes/:id/owners/transfer`
     *  deep links. The form owns its own biometric bottom sheet. */
    const val TRANSFER_OWNERSHIP_HOME_ID_KEY = "homeId"
    const val TRANSFER_OWNERSHIP = "homes/{$TRANSFER_OWNERSHIP_HOME_ID_KEY}/owners/transfer"

    fun transferOwnership(homeId: String): String = "homes/$homeId/owners/transfer"

    /** A11.1 — Tasks map. Gigs-only mode of the MapListHybrid archetype,
     *  opened from the Gigs feed's list/map toggle. Seeded with the active
     *  category so the same filter applies on the map. */
    const val TASKS_MAP_CATEGORY_KEY = "category"
    const val TASKS_MAP = "tasks/map?$TASKS_MAP_CATEGORY_KEY={$TASKS_MAP_CATEGORY_KEY}"

    /** A.x — Explore (neighbourhood discovery surface). */
    const val EXPLORE = "explore"
    const val EXPLORE_LAT_KEY = "lat"
    const val EXPLORE_LNG_KEY = "lng"
    const val EXPLORE_LABEL_KEY = "label"
    const val EXPLORE_ROUTE =
        "$EXPLORE?$EXPLORE_LAT_KEY={$EXPLORE_LAT_KEY}&$EXPLORE_LNG_KEY={$EXPLORE_LNG_KEY}&$EXPLORE_LABEL_KEY={$EXPLORE_LABEL_KEY}"

    /** Everything the person saved, on one category or all of it: the Record tab of their profile, and "View" on "Saved.". */
    const val SAVED_ROUTE = "saved?category={category}"

    fun saved(category: String?): String = if (category == null) "saved" else "saved?category=${Uri.encode(category)}"

    /** BLOCK 2E — Saved Places list. */
    const val SAVED_PLACES = "saved-places"
    const val SAVE_PLACE = "saved-places/add"

    fun explore(
        latitude: Double,
        longitude: Double,
        label: String,
    ): String = "$EXPLORE?$EXPLORE_LAT_KEY=$latitude&$EXPLORE_LNG_KEY=$longitude&$EXPLORE_LABEL_KEY=${Uri.encode(label)}"

    /** B.1 prerequisite — the old pushed Mailbox. The Mailbox is the Mail tab's top screen now; this only opens it. */
    const val MAILBOX_ROOT = "mailbox/root"

    /** A.x — Mailbox map. */
    const val MAILBOX_MAP = "mailbox/map"

    /** A17.4 — Community mail feed (neighborhood / civic). */
    const val MAILBOX_COMMUNITY = "mailbox/community"

    /** Family Mail Party — household co-opening (discover / live session). */
    const val MAILBOX_PARTY = "mailbox/party"

    /** Home Records — the linked-asset hub behind the Mailbox. */
    const val MAILBOX_HOME_RECORDS = "mailbox/records"

    /** A14.8 — Vacation hold (scheduling + active variants). */
    const val MAILBOX_VACATION = "mailbox/vacation"

    /** The same from "Going away?": the page then says what else the dates are for. */
    const val MAILBOX_VACATION_AWAY = "$MAILBOX_VACATION?$VACATION_AWAY_KEY=true"
    const val MAILBOX_VACATION_PAGE = "$MAILBOX_VACATION?$VACATION_AWAY_KEY={$VACATION_AWAY_KEY}"

    /**
     * A13.16 — My Mail Day editor. `{variant}` accepts "populated" (default)
     * or "empty" to switch between the mid-afternoon triage view and the
     * "nothing new today" hero. The Mailbox root header CTA pushes
     * "populated"; the deep link `pantopus://mailbox/mailday` lands here too.
     */
    const val MAIL_DAY = "mailbox/mailday/{variant}"

    fun mailDay(variant: String = "populated"): String = "mailbox/mailday/$variant"

    /** A.x — Membership detail for a persona. */
    const val MEMBERSHIP_DETAIL_PERSONA_ID_KEY = "personaId"
    const val MEMBERSHIP_DETAIL = "personas/{$MEMBERSHIP_DETAIL_PERSONA_ID_KEY}/membership"

    fun membershipDetail(personaId: String): String = "personas/$personaId/membership"

    /**
     * C5 — Persona DM thread (A15.4 creator side / A15.5 fan side). Addressed
     * by thread id: persona DMs carry no counterparty user id on the wire, so
     * there is nothing else to route on.
     */
    const val PERSONA_DM_PERSONA_ID_KEY = "personaId"
    const val PERSONA_DM_THREAD_ID_KEY = "threadId"
    const val PERSONA_DM_THREAD =
        "personas/{$PERSONA_DM_PERSONA_ID_KEY}/dms/{$PERSONA_DM_THREAD_ID_KEY}"

    fun personaDmThread(
        personaId: String,
        threadId: String,
    ): String = "personas/$personaId/dms/$threadId"

    /** C5 — Fan-side persona inbox for one persona (A15.5). */
    const val FAN_INBOX_PERSONA_ID_KEY = "personaId"
    const val FAN_INBOX = "personas/{$FAN_INBOX_PERSONA_ID_KEY}/inbox"

    fun fanInbox(personaId: String): String = "personas/$personaId/inbox"

    /** A.5 — Professional profile. */
    const val PROFESSIONAL_PROFILE = "professional-profile"

    /** A.6 — Edit persona. */
    const val EDIT_PERSONA_PERSONA_ID_KEY = "personaId"
    const val EDIT_PERSONA = "personas/{$EDIT_PERSONA_PERSONA_ID_KEY}/edit"

    fun editPersona(personaId: String): String = "personas/$personaId/edit"

    /** A.7 — Compose broadcast from a persona. */
    const val COMPOSE_BROADCAST_PERSONA_ID_KEY = "personaId"
    const val COMPOSE_BROADCAST = "personas/{$COMPOSE_BROADCAST_PERSONA_ID_KEY}/broadcast/new"

    fun composeBroadcast(personaId: String): String = "personas/$personaId/broadcast/new"

    // ---- Batch 2 (B1.6) routing seam --------------------------------------
    // Pre-staged so every batch-2 screen (B2–B5) lands its navigation without
    // colliding on this file. Each is wired to NotYetAvailableView in the
    // NavHost below; when an A.x screen ships, swap that one composable body
    // for the real screen (the route + builder here are already correct).

    /** A17.11 — Stamps / postage wallet. */
    const val STAMPS = "mailbox/stamps"

    /** A17.12 — Mail-derived task detail. `:taskId` is the Task UUID. */
    const val MAIL_TASK_ID_KEY = "taskId"
    const val MAIL_TASK = "mailbox/tasks/{$MAIL_TASK_ID_KEY}"

    fun mailTask(taskId: String): String = "mailbox/tasks/$taskId"

    /**
     * A17.12 (list) — every mail-linked task. All three legs are optional;
     * absent ones travel as the `-` sentinel. When `mailId` is present the
     * screen opens in its create frame for that mail.
     */
    const val MAIL_TASK_LIST =
        "mailbox/tasks?mailId={mailId}&mailSubject={mailSubject}&mailSender={mailSender}"

    fun mailTaskList(
        mailId: String? = null,
        mailSubject: String? = null,
        mailSender: String? = null,
    ): String {
        fun leg(value: String?) = Uri.encode(value?.takeIf { it.isNotBlank() } ?: MAIL_TASK_LIST_NONE)
        return "mailbox/tasks?mailId=${leg(mailId)}" +
            "&mailSubject=${leg(mailSubject)}&mailSender=${leg(mailSender)}"
    }

    /** A17.13 — Auto-translated mail view. `:mailId` is the source Mail UUID. */
    const val TRANSLATION_MAIL_ID_KEY = "mailId"
    const val TRANSLATION = "mailbox/translation/{$TRANSLATION_MAIL_ID_KEY}"

    fun translation(mailId: String): String = "mailbox/translation/$mailId"

    /**
     * A17.14 — Unboxing capture flow for a delivered package. The route
     * carries the originating mail id; without one the screen has nothing
     * to persist and says so. Absent ids travel as the `-` sentinel.
     */
    const val UNBOXING = "mailbox/unboxing?mailId={mailId}"

    fun unboxing(mailId: String? = null): String =
        "mailbox/unboxing?mailId=" + Uri.encode(mailId?.takeIf { it.isNotBlank() } ?: UNBOXING_MAIL_ID_NONE)

    /**
     * A17.8 → "Ask a Neighbor" — the package-help gig created from a mailbox
     * package. Carries the source mail id plus RN's `mode=pre|post` leg
     * (`src/app/mailbox/gig.tsx`).
     */
    const val PACKAGE_GIG = "mailbox/gig?mailId={mailId}&mode={mode}"

    fun packageGig(
        mailId: String,
        isPreDelivery: Boolean,
    ): String {
        val mode = if (isPreDelivery) PACKAGE_GIG_MODE_PRE else PACKAGE_GIG_MODE_POST
        val leg = Uri.encode(mailId.takeIf { it.isNotBlank() } ?: PACKAGE_GIG_MAIL_ID_NONE)
        return "mailbox/gig?mailId=$leg&mode=$mode"
    }

    /** A10.11 — Earn dashboard (Wallet sibling). */
    const val EARN = "mailbox/earn"

    /** A10.7 — Business owner view. `:businessId` is the business User UUID.
     *  Plural `businesses/{id}`; the public profile (A10.6) is the singular
     *  `business/{id}` (see [BUSINESS_PROFILE]). */
    const val BUSINESS_OWNER_ID_KEY = "businessId"
    const val BUSINESS_OWNER = "businesses/{$BUSINESS_OWNER_ID_KEY}"

    fun businessOwner(businessId: String): String = "businesses/$businessId"

    /** The owner dashboard opened on one of its sections ([OwnerSection]), from the side menu or a link. */
    const val BUSINESS_OWNER_SECTION_KEY = "section"
    const val BUSINESS_OWNER_SECTION = "businesses/{$BUSINESS_OWNER_ID_KEY}/section/{$BUSINESS_OWNER_SECTION_KEY}"

    fun businessOwnerSection(
        businessId: String,
        section: OwnerSection,
    ): String = "businesses/$businessId/section/${section.key}"

    /** Orders, bookings, quotes and receipts, all in one place. */
    const val MY_ORDERS = "my-orders"

    /**
     * "Orders, bookings & rewards" (nav simplification spec 2.4) as the graph declares it: [MY_ORDERS] with the segment a
     * link or an old menu row asks for (`?tab=active|orders|bookings|receipts|rewards`, as on the web).
     */
    const val MY_ORDERS_TAB_KEY = "tab"
    const val MY_ORDERS_ROUTE = "$MY_ORDERS?$MY_ORDERS_TAB_KEY={$MY_ORDERS_TAB_KEY}"

    fun myOrders(segment: ActivitySegment?): String = MY_ORDERS + (segment?.let { "?$MY_ORDERS_TAB_KEY=${it.key}" } ?: "")

    /** Orders & receipts as it was, with every one of its filters: the hub's "All activity". */
    const val MY_ORDERS_ALL = "my-orders/all"

    /**
     * Business Mode (nav simplification spec 3.2): a business's five tab roots, pushed over the Personal screen the
     * person was on (Back to Personal pops them). [BIZ_SUB_KEY] picks a sub-tab; Orders also takes the order a notice
     * names, and Orders and Catalog carry the owner so the bookings screens read it as their own routes do.
     */
    const val BIZ_SUB_KEY = "sub"
    const val BIZ_HOME = "biz/{$BUSINESS_OWNER_ID_KEY}/home"
    private const val BIZ_OWNER_ARGS =
        "${SchedulingRoutes.ARG_OWNER_KIND}={${SchedulingRoutes.ARG_OWNER_KIND}}" +
            "&${SchedulingRoutes.ARG_OWNER_ID}={${SchedulingRoutes.ARG_OWNER_ID}}"
    const val BIZ_ORDERS =
        "biz/{$BUSINESS_OWNER_ID_KEY}/orders?$BIZ_SUB_KEY={$BIZ_SUB_KEY}&$BUSINESS_ORDERS_ORDER_KEY={$BUSINESS_ORDERS_ORDER_KEY}" +
            "&${SchedulingRoutes.ARG_WAITING}={${SchedulingRoutes.ARG_WAITING}}&$BIZ_OWNER_ARGS"
    const val BIZ_CATALOG = "biz/{$BUSINESS_OWNER_ID_KEY}/catalog?$BIZ_SUB_KEY={$BIZ_SUB_KEY}&$BIZ_OWNER_ARGS"
    const val BIZ_MONEY = "biz/{$BUSINESS_OWNER_ID_KEY}/money?$BIZ_SUB_KEY={$BIZ_SUB_KEY}"
    const val BIZ_CUSTOMERS = "biz/{$BUSINESS_OWNER_ID_KEY}/customers?$BIZ_SUB_KEY={$BIZ_SUB_KEY}"

    /** Each tab's route as the graph declares it. */
    fun bizRoute(tab: BusinessTab): String =
        when (tab) {
            BusinessTab.Home -> BIZ_HOME
            BusinessTab.Orders -> BIZ_ORDERS
            BusinessTab.Catalog -> BIZ_CATALOG
            BusinessTab.Money -> BIZ_MONEY
            BusinessTab.Customers -> BIZ_CUSTOMERS
        }

    /**
     * [tab] of [businessId], on [sub] (or its first sub-tab) and, for Orders, on the order a notice names or, with
     * [waiting], on the booking requests waiting for an answer.
     */
    fun bizTab(
        businessId: String,
        tab: BusinessTab,
        sub: BusinessSub? = null,
        orderId: String? = null,
        waiting: Boolean = false,
    ): String {
        val query =
            listOfNotNull(
                sub?.let { "$BIZ_SUB_KEY=${it.key}" },
                orderId?.takeIf { tab == BusinessTab.Orders }?.let { "$BUSINESS_ORDERS_ORDER_KEY=$it" },
                "${SchedulingRoutes.ARG_WAITING}=1".takeIf { waiting && tab == BusinessTab.Orders },
                ("${SchedulingRoutes.ARG_OWNER_KIND}=${SchedulingRoutes.OWNER_KIND_BUSINESS}&${SchedulingRoutes.ARG_OWNER_ID}=$businessId")
                    .takeIf { tab == BusinessTab.Orders || tab == BusinessTab.Catalog },
            ).joinToString("&")
        return "biz/$businessId/${tab.key}" + if (query.isEmpty()) "" else "?$query"
    }

    /** "What do you need?" (Track A 2A): the ask, for the Home Today shows (or none). */
    const val DISPATCH_ASK =
        "dispatch/ask?${DispatchAskViewModel.HOME_ID_KEY}={${DispatchAskViewModel.HOME_ID_KEY}}" +
            "&${DispatchAskViewModel.PROMPT_KEY}={${DispatchAskViewModel.PROMPT_KEY}}"

    /** The ask; with [prompt] it starts from those words and drafts at once (2C: ask people who lend). */
    fun dispatchAsk(
        homeId: String?,
        prompt: String? = null,
    ): String =
        "dispatch/ask?${DispatchAskViewModel.HOME_ID_KEY}=${homeId.orEmpty()}" +
            "&${DispatchAskViewModel.PROMPT_KEY}=${java.net.URLEncoder.encode(prompt.orEmpty(), "UTF-8").replace("+", "%20")}"

    /** One "What do you need?" request, for the requester or, with [businessId], as that business (Track A 2A). */
    const val DISPATCH =
        "dispatch/{${DispatchViewModel.DISPATCH_ID_KEY}}?${DispatchViewModel.BUSINESS_ID_KEY}={${DispatchViewModel.BUSINESS_ID_KEY}}"

    fun dispatch(
        dispatchId: String,
        businessId: String? = null,
    ): String = "dispatch/$dispatchId" + (businessId?.let { "?${DispatchViewModel.BUSINESS_ID_KEY}=$it" } ?: "")

    /** Track A 2C: "Sell, rent out or give away", "Looking for something?", and one item's page. */
    const val SELL_ITEM = "dispatch-sell?${SellItemViewModel.HOME_ID_KEY}={${SellItemViewModel.HOME_ID_KEY}}"

    fun sellItem(homeId: String?): String = "dispatch-sell" + (homeId?.let { "?${SellItemViewModel.HOME_ID_KEY}=$it" } ?: "")

    const val WANT = "dispatch-want?${WantViewModel.HOME_ID_KEY}={${WantViewModel.HOME_ID_KEY}}"

    fun want(homeId: String?): String = "dispatch-want" + (homeId?.let { "?${WantViewModel.HOME_ID_KEY}=$it" } ?: "")

    const val ITEM = "dispatch-item/{${ItemViewModel.ITEM_ID_KEY}}"

    fun item(itemId: String): String = "dispatch-item/$itemId"

    /** A Crew Day's homes, for the crew (Track A 2B). */
    const val CREW_DAY =
        "dispatch-crew-day/{${CrewDayViewModel.GROUP_ID_KEY}}?${CrewDayViewModel.BUSINESS_ID_KEY}={${CrewDayViewModel.BUSINESS_ID_KEY}}"

    fun crewDay(
        groupId: String,
        businessId: String?,
    ): String = "dispatch-crew-day/$groupId" + (businessId?.let { "?${CrewDayViewModel.BUSINESS_ID_KEY}=$it" } ?: "")

    /** Wave D: the person's pickup orders ("My Orders"), and one of them as its pickup pass. */
    const val PICKUP_ORDERS = "pickup-orders"
    const val ORDER_TRACKER = "order/{$ORDER_TRACKER_ID_KEY}"

    fun orderTracker(orderId: String): String = "order/$orderId"

    /** Wave 1: the person's punch cards and gift cards ("Rewards"), and a business's own punch card. */
    const val REWARDS = "rewards"
    const val BUSINESS_LOYALTY = "businesses/{$BUSINESS_LOYALTY_ID_KEY}/loyalty"

    fun businessLoyalty(businessId: String): String = "businesses/$businessId/loyalty"

    /** Wave D: the business's live order queue (`orders.manage`), on one order when a notice names it. */
    const val BUSINESS_ORDERS = "businesses/{$BUSINESS_ORDERS_ID_KEY}/orders?$BUSINESS_ORDERS_ORDER_KEY={$BUSINESS_ORDERS_ORDER_KEY}"

    fun businessOrders(
        businessId: String,
        orderId: String? = null,
    ): String = "businesses/$businessId/orders" + (orderId?.let { "?$BUSINESS_ORDERS_ORDER_KEY=$it" } ?: "")

    /** The quotes a business sent, by where they stand. Reuses [BUSINESS_OWNER_ID_KEY]. */
    const val BUSINESS_QUOTES = "businesses/{$BUSINESS_OWNER_ID_KEY}/quotes"

    fun businessQuotes(businessId: String): String = "businesses/$businessId/quotes"

    /** Who on the team did what. Reuses [BUSINESS_OWNER_ID_KEY]. */
    const val BUSINESS_ACTIVITY = "businesses/{$BUSINESS_OWNER_ID_KEY}/activity"

    fun businessActivity(businessId: String): String = "businesses/$businessId/activity"

    /** B2C — Business team & roles management. Reuses [BUSINESS_OWNER_ID_KEY]. */
    const val BUSINESS_TEAM = "businesses/{$BUSINESS_OWNER_ID_KEY}/team"

    fun businessTeam(businessId: String): String = "businesses/$businessId/team"

    /** C3 — Business Stripe Connect payouts. Reuses [BUSINESS_OWNER_ID_KEY]. */
    const val BUSINESS_PAYMENTS_OWNER = "businesses/{$BUSINESS_OWNER_ID_KEY}/payments"

    fun businessPaymentsOwner(businessId: String): String = "businesses/$businessId/payments"

    /** C3 — Business invoicing (list / create / void). Reuses [BUSINESS_OWNER_ID_KEY]. */
    const val BUSINESS_INVOICES_OWNER = "businesses/{$BUSINESS_OWNER_ID_KEY}/invoices"

    fun businessInvoicesOwner(businessId: String): String = "businesses/$businessId/invoices"

    /** Wave A — the Money hub (`finance.view`). Reuses [BUSINESS_OWNER_ID_KEY]. */
    const val BUSINESS_MONEY = "businesses/{$BUSINESS_OWNER_ID_KEY}/money"

    fun businessMoney(businessId: String): String = "businesses/$businessId/money"

    /** Wave A — the statement on a phone (board M2). Reuses [BUSINESS_OWNER_ID_KEY]. */
    const val BUSINESS_STATEMENT = "businesses/{$BUSINESS_OWNER_ID_KEY}/money/statement"

    fun businessStatement(businessId: String): String = "businesses/$businessId/money/statement"

    /** Wave A — People you know (board M3), optionally opening on a chip (`new`). Reuses [BUSINESS_OWNER_ID_KEY]. */
    const val BUSINESS_CUSTOMERS = "businesses/{$BUSINESS_OWNER_ID_KEY}/money/customers?filter={${BUSINESS_CUSTOMERS_FILTER_KEY}}"

    fun businessCustomers(
        businessId: String,
        filter: String? = null,
    ): String = "businesses/$businessId/money/customers" + (filter?.let { "?filter=$it" } ?: "")

    /**
     * Fast business onboarding: Find your business in claim mode for an existing business, from its dashboard's
     * claim banner (`business_claim`).
     */
    const val BUSINESS_CLAIM = "businesses/{${BusinessClaimViewModel.EXISTING_BUSINESS_KEY}}/claim"

    fun businessClaim(businessId: String): String = "businesses/$businessId/claim"

    /** "Your business file" (`business_file`). Reuses [BUSINESS_OWNER_ID_KEY]. */
    const val BUSINESS_FILE = "businesses/{$BUSINESS_OWNER_ID_KEY}/file"

    fun businessFile(businessId: String): String = "businesses/$businessId/file"

    /** C3 — Business legal record + verification. Reuses [BUSINESS_OWNER_ID_KEY]. */
    const val BUSINESS_LEGAL = "businesses/{$BUSINESS_OWNER_ID_KEY}/legal"

    fun businessLegal(businessId: String): String = "businesses/$businessId/legal"

    /** Locations & Hours list MVP. Reuses [BUSINESS_OWNER_ID_KEY]. */
    const val BUSINESS_LOCATIONS = "businesses/{$BUSINESS_LOCATIONS_BUSINESS_ID_KEY}/locations"

    fun businessLocations(businessId: String): String = "businesses/$businessId/locations"

    /** One location's address, weekly and holiday hours; [NEW_LOCATION_ID] adds one. */
    const val BUSINESS_LOCATION_EDITOR = "businesses/{$LOCATION_EDITOR_BUSINESS_ID_KEY}/locations/{$LOCATION_EDITOR_LOCATION_ID_KEY}"

    fun businessLocationEditor(
        businessId: String,
        locationId: String,
    ): String = "businesses/$businessId/locations/$locationId"

    /** C2 — the catalog manager, from the side menu's Catalog row (the owner screen draws it in place). */
    const val BUSINESS_CATALOG_ITEM_KEY = "item"
    const val BUSINESS_CATALOG =
        "businesses/{$BUSINESS_CATALOG_BUSINESS_ID_KEY}/catalog?$BUSINESS_CATALOG_ITEM_KEY={$BUSINESS_CATALOG_ITEM_KEY}"

    /** [itemId]: the item to open there (Insights' "Update … stock"). */
    fun businessCatalog(
        businessId: String,
        itemId: String? = null,
    ): String = "businesses/$businessId/catalog" + itemId?.let { "?$BUSINESS_CATALOG_ITEM_KEY=$it" }.orEmpty()

    /** The business's inbox, from the side menu's Inbox row (the owner screen draws it in place). */
    const val BUSINESS_INBOX = "businesses/{$BUSINESS_INBOX_BUSINESS_ID_KEY}/inbox"

    fun businessInbox(businessId: String): String = "businesses/$businessId/inbox"

    /** A18.5 — "View as" identity preview. */
    const val VIEW_AS = "identity/preview"

    /** A18.4 — Persistent "waiting for approval" room. `:homeId` is the home UUID. */
    const val WAITING_ROOM_HOME_ID_KEY = "homeId"
    const val WAITING_ROOM = "homes/{$WAITING_ROOM_HOME_ID_KEY}/waiting-room"

    fun waitingRoom(homeId: String): String = "homes/$homeId/waiting-room"

    /** "Someone confirmed they own your home": the page for the people at the home (VERIFY2). */
    const val OWNER_NOTICE = "homes/{$OWNER_NOTICE_HOME_ID_KEY}/owner-notice/{$OWNER_NOTICE_CLAIM_ID_KEY}"

    fun ownerNotice(
        homeId: String,
        claimId: String,
    ): String = "homes/$homeId/owner-notice/$claimId"

    /**
     * A18 — claim status / waiting surface for a single ownership claim,
     * opened from a My Claims row. Mirrors iOS `HubRoute.claimStatus`.
     */
    const val CLAIM_STATUS_CLAIM_ID_KEY = "claimId"
    const val CLAIM_STATUS = "homes/claims/{$CLAIM_STATUS_CLAIM_ID_KEY}/status"

    fun claimStatus(claimId: String): String = "homes/claims/$claimId/status"
}

/** Opens [route] in place of the page it was opened from, which is done with: Done after booking again isn't the cancelled one. */
private fun NavHostController.leaveFor(
    route: String,
    leaving: Int,
) = navigate(route) { popUpTo(leaving) { inclusive = true } }

/** Where a button of a person's own insights opens; null for one this app has no screen for, which isn't drawn. */
private fun insightRoute(action: InsightActionDto): String? {
    val id = action.id.orEmpty()
    return when (action.kind) {
        "insights" -> action.path?.let(ChildRoutes::insights)
        "home_money" -> ChildRoutes.placeDetail(id, "money")
        "find_order" -> ChildRoutes.ORDER_BOOK_SHOP
        "payouts" -> ChildRoutes.SETTINGS_PAYMENTS
        "edit_post" -> ChildRoutes.editPost(id)
        "open_plan", "plan_again" -> PlansRoutes.plan(id)
        "edit_listing" -> ChildRoutes.editListing(id)
        "new_listing" -> ChildRoutes.COMPOSE_LISTING
        "see_offers" -> if (action.about == "task") ChildRoutes.gigDetail(id) else ChildRoutes.listingOffers(id)
        "edit_task" -> id.takeIf { it.isNotBlank() }?.let { ChildRoutes.editGig(it, quiet = true) }
        "new_task" -> ChildRoutes.quickPostGig(GigsCategory.All.key)
        "find_tasks" -> ChildRoutes.GIGS_FEED
        else -> null
    }
}

/** Opens it. A plan or a task its insights were opened from is right under them: they close, instead of a second copy opening. */
private fun NavHostController.openInsightAction(action: InsightActionDto) {
    val route = insightRoute(action) ?: return
    val under = previousBackStackEntry
    val isUnder =
        action.id != null &&
            when (action.kind) {
                "open_plan", "plan_again" -> under?.arguments?.getString(PlansRoutes.PLAN_ID_KEY) == action.id
                "see_offers" -> action.about == "task" && under?.destination?.route?.startsWith("gigs/{") == true
                else -> false
            }
    if (isUnder) popBackStack() else navigate(route)
}

/** Opens a business's page on its bag ("Order again"). */
private fun NavHostController.openBag(businessId: String) =
    navigate(ChildRoutes.businessProfile(businessId, opening = StorefrontOpening(bag = true)))

/** Opens a payment page's address in the app's own payment screen; false for any other address. */
private fun NavHostController.openPayment(url: String): Boolean {
    navigate(PayRoutes.forUrl(url) ?: return false)
    return true
}

/** Opens the customer's chat with the business they booked; [leaving] is the booking page it was booked on, which is done with. */
private fun NavHostController.openBookedBusinessChat(
    business: BookedBusiness,
    leaving: Int? = null,
) = navigate(ChildRoutes.chatConversationFromPicker(business.id, business.name, initialsFromName(business.name), false, null)) {
    leaving?.let { popUpTo(it) { inclusive = true } }
}

private fun NavHostController.isOnBackStack(route: String): Boolean = runCatching { getBackStackEntry(route) }.isSuccess

/** Business Mode's tab that is open over its Home, under whatever is on top; null on Home or out of Business Mode. */
private fun NavHostController.bizTabOverHome(): BusinessTab? =
    BusinessTab.entries.firstOrNull { it != BusinessTab.Home && isOnBackStack(ChildRoutes.bizRoute(it)) }

/** The business whose tabs are open. */
private fun NavHostController.bizTabsOf(): String? =
    runCatching { getBackStackEntry(ChildRoutes.BIZ_HOME) }.getOrNull()?.arguments?.getString(ChildRoutes.BUSINESS_OWNER_ID_KEY)

/** [tab] opens from its start the next time. */
private fun NavHostController.forgetBizTab(tab: BusinessTab) {
    graph.findNode(ChildRoutes.bizRoute(tab))?.let { clearBackStack(it.id) }
}

/**
 * [tab] of the open business, where the person left it: its sub-tab, its scroll and any screen over it (lead ruling B6,
 * 2026-12-21). One asked for on a [sub], an [orderId] or what is [waiting] opens there instead. The lit tab first goes
 * back to its own top screen and, already on it, starts again.
 */
private fun NavHostController.openBizTab(
    businessId: String,
    tab: BusinessTab,
    sub: BusinessSub? = null,
    orderId: String? = null,
    waiting: Boolean = false,
) {
    val open = bizTabOverHome()
    if (tab == BusinessTab.Home) {
        popBackStack(ChildRoutes.BIZ_HOME, inclusive = false, saveState = open != null)
        return
    }
    val asked = sub != null || orderId != null || waiting
    if (tab == open && !asked && popBackStack(ChildRoutes.bizRoute(tab), inclusive = false)) return
    val fresh = asked || tab == open
    if (fresh) forgetBizTab(tab)
    navigate(ChildRoutes.bizTab(businessId, tab, sub, orderId, waiting)) {
        popUpTo(ChildRoutes.BIZ_HOME) { saveState = open != null && open != tab }
        restoreState = !fresh
    }
}

/** Out of a business: its tabs close, and where the person was in each goes with them. */
private fun NavHostController.closeBizTabs() {
    if (isOnBackStack(ChildRoutes.BIZ_HOME)) popBackStack(ChildRoutes.BIZ_HOME, inclusive = true)
    BusinessTab.entries.filter { it != BusinessTab.Home }.forEach(::forgetBizTab)
}

/** The person's own chat with [personId], or in room [roomId], is the screen on top. */
private fun NavHostController.isOnChat(
    roomId: String,
    personId: String?,
): Boolean {
    val open = currentBackStackEntry?.takeIf { it.destination.route == ChildRoutes.CHAT_CONVERSATION }?.arguments ?: return false
    if (!open.getString(ChildRoutes.CHAT_BUSINESS_ID_KEY).isNullOrBlank()) return false
    val id = open.getString(ChildRoutes.CHAT_ID_KEY)
    return when (open.getString(ChildRoutes.CHAT_KIND_KEY)) {
        "person" -> personId != null && id == personId
        "room" -> id == roomId
        else -> false
    }
}

private tailrec fun android.content.Context.findActivity(): android.app.Activity? =
    when (this) {
        is android.app.Activity -> this
        is android.content.ContextWrapper -> baseContext.findActivity()
        else -> null
    }

private fun NavHostController.navigateToRootTab(
    route: PantopusRoute,
    restoreState: Boolean = true,
) {
    navigate(route.path) {
        popUpTo(graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        this.restoreState = restoreState
    }
}

/**
 * A verify-sheet door opens its real flow (Wedge v2 D3); the Place dashboard and the Place detail pages share it. The
 * fast checks (FASTVERIFY) open on the per-way verify route, with [address] for their words.
 */
internal fun NavHostController.openPlaceVerify(
    method: PlaceVerifyMethod,
    homeId: String,
    address: String = "",
) {
    when (method) {
        PlaceVerifyMethod.DOCUMENT -> navigate(ChildRoutes.verifyResidency(homeId))
        PlaceVerifyMethod.MAIL -> navigate(ChildRoutes.postcardVerification(homeId))
        PlaceVerifyMethod.LANDLORD -> navigate(ChildRoutes.verifyLandlord(homeId))
        PlaceVerifyMethod.OWNER -> navigate(ChildRoutes.claimOwnership(homeId))
        PlaceVerifyMethod.PHONE, PlaceVerifyMethod.LOCATION, PlaceVerifyMethod.ID, PlaceVerifyMethod.PRIVATE_ADDRESS ->
            navigate(ChildRoutes.placeVerifyStatus(homeId, method.slug, address))
    }
}

/**
 * Your own profile (`YouScreen`): the cover ☰'s name used to open (`profile?tab=`, which the `monthly_receipt` push
 * still opens), and the bar's Profile tab (founder decision 2026-12-03), which has ☰ where the cover has ✕.
 */
@Composable
private fun OwnProfile(
    navController: NavHostController,
    expandMonthlyReceipt: Boolean = false,
    onClose: () -> Unit = {},
    onOpenMenu: (() -> Unit)? = null,
    scrollToTop: Flow<Unit>? = null,
) {
    YouScreen(
        expandMonthlyReceipt = expandMonthlyReceipt,
        onClose = onClose,
        onOpenMenu = onOpenMenu,
        scrollToTop = scrollToTop,
        onOpenPublicProfile = { userId ->
            navController.navigate(ChildRoutes.publicProfile(userId))
        },
        onOpenPulsePost = { postId ->
            navController.navigate(ChildRoutes.pulsePost(postId))
        },
        onOpenGig = { gigId -> navController.navigate(ChildRoutes.gigDetail(gigId)) },
        onInviteOwner = { homeId, email ->
            navController.navigate(ChildRoutes.inviteOwner(homeId, email))
        },
        onDisambiguateMail = { mailId ->
            navController.navigate(ChildRoutes.disambiguateMail(mailId))
        },
        onOpenPrivacyHandshake = { handle ->
            navController.navigate(ChildRoutes.privacyHandshake(handle))
        },
        onOpenInviteToken = { token ->
            navController.navigate(ChildRoutes.tokenAccept(token))
        },
        onOpenCeremonialMail = {
            navController.navigate(ChildRoutes.CEREMONIAL_MAIL)
        },
        onOpenCeremonialMailOpen = { mailId ->
            navController.navigate(ChildRoutes.ceremonialMailOpen(mailId))
        },
        onOpenEditProfile = {
            navController.navigate(ChildRoutes.EDIT_PROFILE)
        },
        onOpenSettings = { navController.navigate(ChildRoutes.MENU) },
        onOpenCitySetting = { navController.navigate(ChildRoutes.EDIT_PROFILE_CITY) },
        onOpenHelp = { navController.navigate(ChildRoutes.SETTINGS_HELP) },
        onOpenMyPosts = { navController.navigate(ChildRoutes.MY_POSTS) },
        onOpenConnections = { navController.navigate(ChildRoutes.CONNECTIONS) },
        onOpenSupportTrains = { navController.navigate(ChildRoutes.SUPPORT_TRAINS) },
        onOpenSavedPlaces = { navController.navigate(ChildRoutes.SAVED_PLACES) },
        onQuotePost = { postId -> navController.navigate(ChildRoutes.quotePost(postId)) },
        onOpenSavedPosts = { navController.navigate(ChildRoutes.saved("posts")) },
        // A card left for you, written back: the thread with its visitor.
        onOpenConversation = { userId, name, draft ->
            val route =
                ChildRoutes.chatConversationFromPicker(
                    userId = userId,
                    displayName = name.orEmpty(),
                    initials = initialsFromName(name.orEmpty()),
                    verified = false,
                    locality = null,
                )
            navController.navigate(ChildRoutes.withDraft(route, draft))
        },
    )
}

/**
 * Re-tapping the lit bar tab returns to that tab's first screen, as tab bars
 * usually do; Place's first screen is the person's place itself (never a list
 * under it). When the lit tab's screens sit on another root (Tasks opened from
 * Nearby's door is lit as Nearby), the tab reopens fresh.
 */
private fun NavHostController.popToTabRoot(tab: PantopusRoute) {
    when {
        isOnBackStack(tab.path) -> popBackStack(tab.path, inclusive = false)
        else ->
            navigate(tab.path) {
                popUpTo(graph.findStartDestination().id)
                launchSingleTop = true
            }
    }
}

internal const val MAIL_GUARD_REASON = "Verify to open Mail"
private const val ACCESS_CODES_GUARD_REASON = "Verify to see access codes"
private const val DOCUMENTS_GUARD_REASON = "Verify to see documents"

/**
 * A screen of personal mail: it asks who's holding the phone before anything on it is made (founder, 2026-11-06), and
 * the guard's 5-minute grace carries the person between mail screens. As in iOS's Mail tab.
 */
private fun NavGraphBuilder.mailComposable(
    navController: NavHostController,
    route: String,
    arguments: List<NamedNavArgument> = emptyList(),
    /** Read once, as the screen opens. */
    asks: () -> Boolean = { true },
    content: @Composable (NavBackStackEntry) -> Unit,
) {
    composable(route = route, arguments = arguments) { entry ->
        val asksHere = rememberSaveable { asks() }
        if (LaunchFeatures.mailbox && asksHere) {
            SensitiveScreenGuard(reason = MAIL_GUARD_REASON, onRejected = { navController.popBackStack() }) {
                content(entry)
            }
        } else {
            content(entry)
        }
    }
}

/** What a card is written over when it is one of Mail's own pages: the Mailbox, a letter or a card, and a card that was sent. */
private val MAIL_UNDER_A_CARD = setOf(PantopusRoute.Mail.path, ChildRoutes.MAILBOX_ITEM_DETAIL, ChildRoutes.MAILBOX_SENT_CARD)

/**
 * Writing a card shows no mail, so it opens without asking who's holding the phone (founder, 2026-12-26). From inside Mail
 * it stays one of Mail's pages, so a card that took long to write doesn't make Mail ask on the way back. Today's card,
 * already sent, asks by itself (`SendCardScreen`).
 */
private fun NavHostController.writesCardInMail(): Boolean {
    val under = previousBackStackEntry?.destination?.route
    // Mail's own + opens the cards first, and the card over them.
    return under in MAIL_UNDER_A_CARD || (under == ChildRoutes.CARD_SHEET && isOnBackStack(PantopusRoute.Mail.path))
}

/**
 * [tab] at its root, with [route] on top so Back lands on the root: the tab selected (another tab's screens kept for
 * it), and everything pushed on [tab] cleared. Place's root is the person's place. Mail's is the Mailbox, so every way
 * into Mail (a side-menu row, a Place card, the Me screen, a mail link or push) opens the Mail tab, never a second
 * Mailbox over another tab (the Mail tab, 2026-10-27).
 */
private fun NavHostController.openTabRoot(
    tab: PantopusRoute,
    route: String? = null,
) {
    // The lit tab: child screens keep the tab they were opened from.
    val litTab =
        PantopusRoute.barTabFor(
            top = PantopusRoute.fromPath(currentDestination?.route),
            rootsOnStack = PantopusRoute.all.filter { isOnBackStack(it.path) },
        )
    if (litTab != tab) navigateToRootTab(tab)
    popToTabRoot(tab)
    if (route != null) navigate(route)
}

/**
 * A Place link (`pantopus://place`, a Place push, Today's ballot card). A Home the person can open becomes the
 * Place tab's root, with the named section page on top so Back lands on Your Place; any other Home's dashboard opens
 * on top of the stack, as before. A bare link opens the root, and the section page for the root's Home once the root
 * is a Home.
 */
private suspend fun NavHostController.openPlaceLink(
    host: HomeTabHostViewModel,
    homeId: String?,
    slug: String?,
) {
    val section = slug?.takeIf { it.isNotBlank() }
    if (homeId.isNullOrBlank()) {
        openTabRoot(PantopusRoute.Place)
        val rootHomeId = section?.let { host.awaitRootHomeId() } ?: return
        // Only while nothing else opened on top of the root meanwhile.
        if (currentDestination?.route == PantopusRoute.Place.path) navigate(ChildRoutes.placeDetail(rootHomeId, section))
        return
    }
    if (host.isOpenable(homeId)) {
        host.switchHome(homeId)
        openTabRoot(PantopusRoute.Place)
    } else {
        val top = currentBackStackEntry
        val showing =
            top?.destination?.route == ChildRoutes.PLACE_DASHBOARD &&
                top.arguments?.getString(PLACE_DASHBOARD_HOME_ID_KEY) == homeId
        if (!showing) navigate(ChildRoutes.placeDashboard(homeId))
    }
    // Pushed on top of the dashboard so Back lands there rather than leaving the stack, matching MailDay.
    section?.let { navigate(ChildRoutes.placeDetail(homeId, it)) }
}

// Posts and Support Trains carry their text, so the composer opens with the draft instead of empty.
private fun routeForAIDraft(draft: ChatAIDraftCard): String =
    when (draft.type) {
        "gig" -> ChildRoutes.composeGig(GigsCategory.All.key)
        "listing" -> ChildRoutes.COMPOSE_LISTING
        // The draft's exact type, dates, place and kinds go along too (AI assistant phase 1 contract, section 8).
        "post" ->
            draft.prefill?.let {
                ChildRoutes.composePost(PulseIntent.fromPostType(it.postType).key, it.body, it.title.orEmpty(), it.post)
            } ?: ChildRoutes.composePost(PulseIntent.Ask.key)
        "support_train" -> ChildRoutes.startSupportTrain(draft.prefill?.body.orEmpty())
        else -> ChildRoutes.composePost(PulseIntent.Ask.key)
    }

/**
 * A draft's button in the Pantopus AI thread. A Moment, a letter and a Christmas card open the app's own composer with
 * the draft filled in (Pantopus AI everywhere contract, section 4), and the person sends from there: the Moment over
 * [momentsTab], where Moments are for this person, so Post lands on its map; the letter on the Mail tab, as every way into
 * Mail opens it, so it passes Mail's "who's holding the phone" check. The card, which shows no mail, and any other draft
 * open over the thread.
 */
private fun NavHostController.openAIDraft(
    draft: ChatAIDraftCard,
    momentsTab: PantopusRoute,
) = when (val opens = draft.opens) {
    is AIComposerDraft.Moment -> openTabRoot(momentsTab, MomentsRoutes.compose(opens))
    is AIComposerDraft.Letter -> openTabRoot(PantopusRoute.Mail, ChildRoutes.ceremonialMailDraft(opens))
    is AIComposerDraft.ChristmasCard -> navigate(ChildRoutes.mailboxCardsDraft(opens))
    null -> navigate(routeForAIDraft(draft))
}

/** An optional (nullable, default-null) string nav arg — query-style args on scheduling routes. */
private fun optionalStringNavArg(name: String) =
    navArgument(name) {
        type = NavType.StringType
        nullable = true
        defaultValue = null
    }

/**
 * The optional `ownerKind`/`ownerId` query args every owner-scoped Calendarly
 * route declares (see `SchedulingRoutes.ARG_OWNER_KIND`). ViewModels rebuild the
 * owner via `SchedulingOwner.fromRoute(SavedStateHandle)`; absent args mean Personal.
 */
private fun schedulingOwnerNavArgs() =
    listOf(
        optionalStringNavArg(SchedulingRoutes.ARG_OWNER_KIND),
        optionalStringNavArg(SchedulingRoutes.ARG_OWNER_ID),
    )

/** What is paid ([subject], the counter's username or the link's token), and a mail offer's coupon for it. */
private fun payNavArgs(subject: String) =
    listOf(
        navArgument(subject) { type = NavType.StringType },
        optionalStringNavArg(PayRoutes.ARG_COUPON),
        optionalStringNavArg(PayRoutes.ARG_OFFER),
    )

/** The optional `homeId` query arg carried by the F8/F9–F14 home scheduling routes. */
private fun schedulingHomeNavArg() = optionalStringNavArg(SchedulingRoutes.ARG_HOME_ID)

/**
 * Signed-in root. Hosts [PantopusBottomBar] + a [NavHost] with the bar's
 * top-level destinations from [PantopusRoute] plus drill-down destinations
 * wired from the Hub.
 *
 * @param inboxBadgeCount Unread count shown on the Messages tab. Wired to
 *     live data in Prompt P8.
 */

/** Home and specialist screens host their own strip; these shared tab and account routes did not. */
private val SAVED_PAGE_OFFLINE_STRIP_ROUTES =
    setOf(
        PantopusRoute.Place.path, PantopusRoute.Today.path, PantopusRoute.Nearby.path, PantopusRoute.Mail.path,
        PantopusRoute.Messages.path, PantopusRoute.Pulse.path, PantopusRoute.Profile.path, ChildRoutes.PLACE_DASHBOARD,
        ChildRoutes.PLACE_DETAIL, ChildRoutes.SAVED_PLACE_DETAIL, ChildRoutes.TAX_APPEAL,
        ChildRoutes.PULSE_FEED, ChildRoutes.PULSE_POST, ChildRoutes.CHAT_CONVERSATION, ChildRoutes.PROFILE,
        ChildRoutes.PUBLIC_PROFILE, ChildRoutes.NOTIFICATIONS_ROUTE, ChildRoutes.CONNECTIONS_ROUTE, ChildRoutes.MY_POSTS_ROUTE,
        ChildRoutes.SAVED_PLACES, ChildRoutes.MENU, ChildRoutes.EXPLORE_ROUTE,
        ChildRoutes.SETTINGS_NOTIFICATIONS, ChildRoutes.SETTINGS_PRIVACY, ChildRoutes.SETTINGS_PRIVACY_DELETE,
        ChildRoutes.BUSINESS_OWNER, ChildRoutes.BUSINESS_CUSTOMERS, ChildRoutes.BUSINESS_MAP_ROUTE, ChildRoutes.ORDER_BOOK_SHOP,
        ChildRoutes.BIZ_HOME, ChildRoutes.BIZ_ORDERS, ChildRoutes.BIZ_CATALOG, ChildRoutes.BIZ_MONEY, ChildRoutes.BIZ_CUSTOMERS,
        MailOffersRoutes.BUSINESS_MAIL_OFFERS, MailOffersRoutes.BUSINESS_CAMPAIGN, MailOffersRoutes.BUSINESS_MAIL_TOTALS,
        MailOffersRoutes.OFFER, MailOffersRoutes.SAVINGS,
    )

/**
 * Screens where the tab bar stays while their page scrolls, as on iPhone: a piece of mail keeps its own bar (the
 * letter's actions) just above it, and the Plans and Moments maps have no page to scroll.
 */
private val TAB_BAR_STAYS_ROUTES = setOf(ChildRoutes.MAILBOX_ITEM_DETAIL, PantopusRoute.Plans.path, PantopusRoute.Moments.path)

/**
 * Screens with no tab bar, as on iPhone: a conversation has the whole window (founder request 2026-11-06), and so does
 * sending a Christmas card, all five steps and the card sent (founder, 2026-11-09), and the Moments viewer and camera
 * (boards V1 to P4). Back returns to the screen underneath, where the bar is.
 */
private val NO_TAB_BAR_ROUTES =
    setOf(
        ChildRoutes.CHAT_CONVERSATION,
        ChildRoutes.MAILBOX_CARDS,
        ChildRoutes.CARD_SHEET,
        ChildRoutes.CARD_PAGE,
        ChildRoutes.AROUND_STORY,
    ) + MomentsRoutes.fullScreen

/** Where the first-run notices may show: nothing else is asking there. */
private val NOTICE_ROUTES = setOf(PantopusRoute.Place.path, PantopusRoute.Today.path)

@Composable
fun RootTabScreen(inboxBadgeCount: Int = 0) {
    val navController = rememberNavController()
    // Wave B: what a business's action chip opens, over the post or the Moment it is on (Back returns to it).
    val businessActions =
        remember(navController) {
            BusinessActionRoutes(
                openBusiness = { business -> navController.navigate(ChildRoutes.businessProfile(business)) },
                openPlan = { planId -> navController.navigate(PlansRoutes.plan(planId)) },
                openChat = { chat ->
                    val room = ChildRoutes.chatConversationRoom(chat.roomId, chat.name, chat.initials, verified = true)
                    navController.navigate(ChildRoutes.withDraft(room, chat.firstWords))
                },
                openPayment = { url -> navController.openPayment(url) },
                openItem = { business, item ->
                    navController.navigate(
                        ChildRoutes.businessProfile(
                            business,
                            source = BusinessBeaconSource.BusinessMoment.key,
                            opening = StorefrontOpening(itemId = item),
                        ),
                    )
                },
                openOrder = { navController.navigate(ChildRoutes.orderTracker(it)) },
                verifyHome = { navController.navigate(ChildRoutes.MY_HOMES) },
            )
        }
    ClosesKeyboardOnNavigation(navController)
    // P6.6 — system share / mail for the placeholder sweep.
    val appContext = androidx.compose.ui.platform.LocalContext.current
    // Every invite carries the person's own link (pantopus.com/join/<code>).
    val inviteShare: InviteShareViewModel = hiltViewModel()
    val sessionViewModel: RootSessionViewModel = hiltViewModel()
    val chatBadgeViewModel: ChatBadgeViewModel = hiltViewModel()
    val mailBadgeViewModel: MailBadgeViewModel = hiltViewModel()
    val currentHandle by sessionViewModel.currentHandle.collectAsStateWithLifecycle()
    val currentPictureUrl by sessionViewModel.currentPictureUrl.collectAsStateWithLifecycle()
    val online by sessionViewModel.isOnline.collectAsStateWithLifecycle()
    val liveInboxBadgeCount by chatBadgeViewModel.unreadMessages.collectAsStateWithLifecycle()
    val unopenedMail by mailBadgeViewModel.unopened.collectAsStateWithLifecycle()
    // The Mail badge reads its count again whenever the app comes back (mail may have come meanwhile).
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { mailBadgeViewModel.refresh() }
    // A home's second location reading, at night, whichever tab the app opens on (VERIFY2).
    NightReadingEffect()
    // "To pay" in the side menu (money loop, Dec 3): its number is read when the app comes back and when the menu opens.
    val toPayBadge: ToPayBadgeViewModel = hiltViewModel()
    // The business map's server switch (founder, 2026-12-09): its side menu row and its route.
    val businessMapGate: BusinessMapGateViewModel = hiltViewModel()
    val businessMapOn by businessMapGate.on.collectAsStateWithLifecycle()
    val toPayCount by toPayBadge.count.collectAsStateWithLifecycle()
    // Wave 1: the side menu's Rewards row, from a server that has punch cards.
    val rewardsGate: RewardsGateViewModel = hiltViewModel()
    val rewardsOn by rewardsGate.on.collectAsStateWithLifecycle()
    // Wave D: what Square's or Shopify's page came back with, for the catalog that began it.
    val posReturns: PosReturnViewModel = hiltViewModel()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        toPayBadge.refresh()
        rewardsGate.refresh()
    }
    // §1C-b — context-aware navigation drawer, opened from the Hub menu button
    // (repurposed from "open Settings"; Settings now lives as a drawer row).
    val navDrawerState = rememberDrawerState(DrawerValue.Closed)
    val navDrawerScope = rememberCoroutineScope()
    // The side menu opens from every tab's top screen (founder decision 2026-10-20).
    val openMenu: () -> Unit = { navDrawerScope.launch { navDrawerState.open() } }
    // Share's "Or share in Pantopus" under Today's sky: the Pulse composer as a Local Update with the picture, or the
    // chat picker; either way Back returns to the screen it came from.
    val skyShare =
        remember(navController) {
            SkySharePantopus(
                onPostToPulse = { file ->
                    navController.navigate(
                        ChildRoutes.composePost(
                            PulseIntent.fromPostType(PulseComposePurpose.LocalUpdate.postType).key,
                            draftFields = PulseComposeDraftFields(postType = PulseComposePurpose.LocalUpdate.postType),
                            attachment = file,
                        ),
                    )
                },
                onSendInChat = { file -> navController.navigate(ChildRoutes.newMessageShare(file)) },
            )
        }

    // Where Pulse opens: its own tab with the Pulse redesign on; with it off, the bar's Pulse tab on its `root/nearby`
    // route (named Nearby until the founder's November 7 decision).
    val openPulseTab: () -> Unit = {
        navController.navigateToRootTab(if (LaunchFeatures.pulseRedesign) PantopusRoute.Pulse else PantopusRoute.Nearby)
    }
    // Place tapped again on its root: one event, which scrolls the root back to the top.
    val placeReselects = remember { MutableSharedFlow<Unit>(extraBufferCapacity = 1) }
    val todayReselects = remember { MutableSharedFlow<Unit>(extraBufferCapacity = 1) }
    val nearbyReselects = remember { MutableSharedFlow<Unit>(extraBufferCapacity = 1) }
    val profileReselects = remember { MutableSharedFlow<Unit>(extraBufferCapacity = 1) }
    var ballotHomeId by rememberSaveable { mutableStateOf<String?>(null) }
    // Add Home in two steps (FASTVERIFY) lands on the new Home's Place with its verify sheet open, once.
    var verifyHomeId by rememberSaveable { mutableStateOf<String?>(null) }
    // Place's "Next step: Add radon test information": Today opens its home setup on this Home's radon question once,
    // then clears it (as on iPhone).
    var radonHomeId by rememberSaveable { mutableStateOf<String?>(null) }
    val openTodayRadon: (String) -> Unit = { homeId ->
        radonHomeId = homeId
        navController.navigateToRootTab(PantopusRoute.Today)
    }
    // The pickup-day journey. Tip card 16's "Set pickup day" opens this Home's "Today at this address" with the pickup
    // editor open, once; its saved box's "See it in Today" opens the Today tab with the next pickup's entry lit, once.
    var pickupEditorHomeId by rememberSaveable { mutableStateOf<String?>(null) }
    var todayPickupHomeId by rememberSaveable { mutableStateOf<String?>(null) }
    val openPickupEditor: (String) -> Unit = { homeId ->
        pickupEditorHomeId = homeId
        navController.navigate(ChildRoutes.placeDetail(homeId, PlaceDetailGroup.TODAY.slug))
    }
    // Child screens keep the tab they were opened from lit (they used to fall
    // back to Place, which also swallowed taps on Place from those screens).
    val backStackEntry by navController.currentBackStackEntryAsState()
    // The request ends with the page it opened, also when that Today never loaded: it doesn't open the editor another day.
    LaunchedEffect(backStackEntry) {
        backStackEntry?.destination?.route?.let { if (it != ChildRoutes.PLACE_DETAIL) pickupEditorHomeId = null }
    }
    val currentRoute =
        remember(backStackEntry) {
            PantopusRoute.barTabFor(
                top = PantopusRoute.fromPath(backStackEntry?.destination?.route),
                rootsOnStack = PantopusRoute.all.filter { navController.isOnBackStack(it.path) },
            )
        }
    // The tab bar slides away while a page scrolls down (founder request 2026-10-30, as on iPhone), never while
    // TalkBack explores the screen. Every new screen, tab or step back starts with it in view.
    val tabBarScroll = remember { TabBarScrollState() }
    val showsTabBar = backStackEntry?.destination?.route !in NO_TAB_BAR_ROUTES
    val touchExploring = rememberTouchExplorationEnabled()
    val tabBarSlides = !touchExploring && showsTabBar && backStackEntry?.destination?.route !in TAB_BAR_STAYS_ROUTES
    val tabBarScrollConnection = rememberTabBarScrollConnection(tabBarScroll, enabled = tabBarSlides)
    // The Moments map has no page to scroll: its bar steps aside while a finger moves the map, and comes back about a
    // second after the map stops (founder request 2026-11-11, as on iPhone).
    var momentsMapMoving by remember { mutableStateOf(false) }
    val momentsBarAway = momentsMapMoving && !touchExploring && backStackEntry?.destination?.route == PantopusRoute.Moments.path
    LaunchedEffect(backStackEntry) {
        tabBarScroll.show()
        momentsMapMoving = false
    }
    // Plans is a tab only while its switch is on, and the bar follows the switch while the app runs.
    val plansGate: PlansGateViewModel = hiltViewModel()
    val plansFlags by plansGate.flags.collectAsStateWithLifecycle()
    val plansSettled by plansGate.settled.collectAsStateWithLifecycle()
    // Moments is a tab only while its switch is on, between Pulse and Plans (founder, 2026-11-08).
    val momentsGate: MomentsGateViewModel = hiltViewModel()
    val momentsOn by momentsGate.on.collectAsStateWithLifecycle()
    val momentsSettled by momentsGate.settled.collectAsStateWithLifecycle()
    // "Pulse, reinvented" (PHASE-1 §2.1): while its switch is on for the person (and the server knows its routes), every
    // Moment is in Pulse, so the Moments tab isn't drawn and Pulse is the new tab; off, the bar and Pulse are today's.
    val reinventedGate: ReinventedPulseGateViewModel = hiltViewModel()
    val pulseReinvented by reinventedGate.shows.collectAsStateWithLifecycle()
    // A person with a Home gets Today as the first tab and opens on it; until then Place is first (founder decision
    // 2026-11-21). Read once, when the tabs are made, from what the phone kept, so the bar never moves while the app
    // is in use: a home set up now shows Today first the next time the app opens. As on iPhone.
    val tabOrder: RootTabOrderViewModel = hiltViewModel()
    val todayFirst = rememberSaveable { tabOrder.todayFirst() }
    // A person with no Home while "Pulse, reinvented" is on for them gets Pulse first and opens on it (founder decision
    // 2026-11-30), read once the same way. As on iPhone.
    val pulseFirst = rememberSaveable { !todayFirst && tabOrder.pulseFirst() }
    val barTabs =
        remember(plansFlags.plans, momentsOn, pulseReinvented) {
            PantopusRoute.barTabs(plansFlags.plans, momentsOn && !pulseReinvented, todayFirst, pulseFirst)
        }
    // Opening on Today (or Pulse): Place stays the start of the stack (its host holds the session's home, and links,
    // the homes sheet and Add Home reach it there), and the first tab opens over it as a tap on its tab does. Until the
    // person first goes to Place it draws nothing and reads nothing ([todayOpening]). A link that is already opening
    // goes first.
    var todayOpening by rememberSaveable { mutableStateOf(todayFirst || pulseFirst) }
    var todayReached by rememberSaveable { mutableStateOf(false) }
    val openingTab = if (pulseFirst) PantopusRoute.plansOffTab else PantopusRoute.Today
    LaunchedEffect(Unit) {
        if (!todayOpening || todayReached) return@LaunchedEffect
        if (DeepLinkRouter.pending.value != null) {
            todayOpening = false
            return@LaunchedEffect
        }
        // Once the stack has its start (Place): the tabs' NavHost is laid out after this effect is first scheduled.
        navController.currentBackStackEntryFlow.first()
        navController.navigateToRootTab(openingTab, restoreState = false)
        todayReached = true
    }
    // Christmas cards (TABCARD): while they're open (the Mailbox's "Send a Christmas card" row shows), Mail wears the
    // red envelope from November 1 to Christmas Day, and the side menu, Today, profiles and chats offer a card.
    val christmasCards: ChristmasCardDoorsViewModel = hiltViewModel()
    val christmasCardsOpen by christmasCards.open.collectAsStateWithLifecycle()
    val thankYouOnly by christmasCards.thankYouOnly.collectAsStateWithLifecycle()
    // The side menu's row, put away with its ✕ for this season on this phone.
    var christmasRowHidden by remember { mutableStateOf(ChristmasMenuRowHidden.read(appContext)) }
    // A photo, video, link or words shared to Pantopus from another app's share sheet opens its composer here.
    val shareInPlaces =
        ShareInPlaces(
            moments = momentsOn,
            pulseReinvented = pulseReinvented,
            plans = plansFlags.plans,
            // A card takes a photo of the person's own while cards are open and the memories key is on.
            cards = christmasCardsOpen && LaunchFeatures.holidayCardMemories,
        )
    ShareInLanding(places = shareInPlaces, name = currentHandle, nav = navController) { shared ->
        ChildRoutes.shareIn(appContext, shared, shareInPlaces)?.let { route ->
            // A Moment is made over the Moments map, so the person lands on it once it has posted (as on iPhone).
            if (shared.destination == ShareInDestination.Moments && !pulseReinvented) {
                navController.navigateToRootTab(PantopusRoute.Moments)
            }
            navController.navigate(route)
        }
    }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { christmasCards.refresh() }
    val openChristmasCards: () -> Unit = { navController.navigate(ChildRoutes.mailboxCards(null)) { launchSingleTop = true } }
    val sendCardTo: ((String, String) -> Unit)? =
        if (LaunchFeatures.holidayCards && LaunchFeatures.mailbox) {
            // Over the chat or the page it was asked for on, so Back returns there. "See it in Sent" goes to Mail.
            { userId, name -> navController.navigate(ChildRoutes.mailboxCardsTo(userId, name)) }
        } else {
            null
        }
    // Joined for a card (TABCARD §3): the first time an account's tabs show on this phone, a Christmas card waiting for
    // it opens on the Mail tab as a tap on it in the Mailbox opens it (Mail's "who's holding the phone" check first).
    val waitingCard: WaitingCardLandingViewModel = hiltViewModel()
    val waitingCardMailId by waitingCard.open.collectAsStateWithLifecycle()
    LaunchedEffect(waitingCardMailId) {
        val mailId = waitingCardMailId ?: return@LaunchedEffect
        waitingCard.opened()
        navController.openTabRoot(PantopusRoute.Mail, ChildRoutes.mailboxItemDetail(mailId))
    }
    // Standing on Plans when the switch turns off lands on Pulse (Nearby with the Pulse redesign off). It waits for
    // the person's answer, so a relaunch that restores the Plans tab isn't moved off it by the moment before the
    // answer is read.
    LaunchedEffect(plansFlags.plans, plansSettled, currentRoute) {
        if (plansSettled && !plansFlags.plans && currentRoute == PantopusRoute.Plans) {
            navController.navigateToRootTab(PantopusRoute.plansOffTab)
        }
    }
    // Standing on Moments when its switch turns off lands on Pulse, once the person's answer is known.
    LaunchedEffect(momentsOn, momentsSettled, currentRoute) {
        if (momentsSettled && !momentsOn && currentRoute == PantopusRoute.Moments) {
            navController.navigateToRootTab(PantopusRoute.momentsOffTab)
        }
    }
    // With every Moment in Pulse, someone standing on the Moments tab (a restored tab) lands on Pulse.
    LaunchedEffect(pulseReinvented, currentRoute) {
        if (pulseReinvented && currentRoute == PantopusRoute.Moments) navController.navigateToRootTab(PantopusRoute.momentsOffTab)
    }
    // A server without the new Pulse's routes is asked again a minute later, on the next tab or return to the app.
    LaunchedEffect(currentRoute) { reinventedGate.retryIfDue() }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { reinventedGate.retryIfDue() }
    // The Moments tab's dot (something new near you since the tab was last open): it goes the moment the tab opens.
    val momentsDot by momentsGate.dot.collectAsStateWithLifecycle()
    val onMomentsTab = momentsOn && currentRoute == PantopusRoute.Moments
    LaunchedEffect(onMomentsTab) { momentsGate.tabShown(onMomentsTab) }
    val dots = if (momentsOn && momentsDot && !onMomentsTab) setOf(PantopusRoute.Moments) else emptySet()
    val resolvedInboxBadgeCount = maxOf(inboxBadgeCount, liveInboxBadgeCount)
    // Messages counts unread chats (on Mail while Mailbox is off, when Mail is the conversation list); Mail counts
    // unopened mail.
    val badges: Map<PantopusRoute, Int> =
        buildMap {
            if (LaunchFeatures.mailbox && unopenedMail > 0) put(PantopusRoute.Mail, unopenedMail)
        }
    // Messages left the bar (founder decision 2026-11-08): the chat button at the top right of every tab's first
    // screen but Mail's opens it, carrying the unread count, and its Back returns to the tab it was opened from, which
    // stays lit on the bar meanwhile. That's the last bar tab shown, however Messages opened (the chat button, a chat
    // push or link, a "Message" button), as on iPhone.
    var messagesReturnPath by rememberSaveable {
        mutableStateOf(
            when {
                pulseFirst -> PantopusRoute.plansOffTab.path
                todayFirst -> PantopusRoute.Today.path
                else -> PantopusRoute.Place.path
            },
        )
    }
    LaunchedEffect(currentRoute, barTabs) { if (currentRoute in barTabs) messagesReturnPath = currentRoute.path }
    val messagesReturnTab = PantopusRoute.fromPath(messagesReturnPath)?.takeIf { it in barTabs } ?: PantopusRoute.Place
    val onMessages = currentRoute == PantopusRoute.messagesTab && currentRoute !in barTabs
    val litTab = if (onMessages) messagesReturnTab else currentRoute
    val closeMessages: () -> Unit = { navController.navigateToRootTab(messagesReturnTab) }
    val messagesEntry =
        remember(resolvedInboxBadgeCount) {
            MessagesEntry(unread = resolvedInboxBadgeCount, open = { navController.navigateToRootTab(PantopusRoute.messagesTab) })
        }
    SideEffect { if (MessagesEntryHolder.current != messagesEntry) MessagesEntryHolder.current = messagesEntry }
    DisposableEffect(Unit) { onDispose { MessagesEntryHolder.current = null } }
    // The bell on Today (December 26): the notices Place's bell opens, over Today, with how many are unread.
    val bellBadge: BellBadgeViewModel = hiltViewModel()
    val unreadNotices by bellBadge.count.collectAsStateWithLifecycle()
    LaunchedEffect(currentRoute) { if (currentRoute == PantopusRoute.Today) bellBadge.refresh() }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { bellBadge.refresh() }
    val noticesEntry =
        remember(unreadNotices) {
            NotificationsEntry(
                unread = unreadNotices,
                open = { navController.navigate(ChildRoutes.NOTIFICATIONS) { launchSingleTop = true } },
            )
        }
    SideEffect { if (NotificationsEntryHolder.current != noticesEntry) NotificationsEntryHolder.current = noticesEntry }
    DisposableEffect(Unit) { onDispose { NotificationsEntryHolder.current = null } }
    // The quote above a chat reply opens its Moment in the viewer, while Moments is on.
    val momentScope = rememberCoroutineScope()
    val openMoment: (String, () -> Unit) -> Unit =
        remember(navController, momentsGate) {
            { momentId, onEnded ->
                momentScope.launch {
                    if (momentsGate.queue(momentId)) navController.navigate(MomentsRoutes.WATCH) { launchSingleTop = true } else onEnded()
                }
            }
        }
    SideEffect { MomentOpenHolder.current = if (momentsOn) openMoment else null }
    DisposableEffect(Unit) { onDispose { MomentOpenHolder.current = null } }
    // A profile picture wears its person's Moments ring, and a tap on a ringed picture plays them.
    val momentRings =
        remember(navController, momentsGate) {
            MomentRingsEntry(rings = momentsGate.peopleRings, watched = momentsGate.watched, want = momentsGate::wantRing) { ring ->
                // On a profile opened from the viewer, a ring opens no second viewer: the Moment under it is one Back away.
                val watching = runCatching { navController.getBackStackEntry(MomentsRoutes.WATCH) }.isSuccess
                if (!watching) {
                    momentsGate.queueRing(ring)
                    navController.navigate(MomentsRoutes.WATCH) { launchSingleTop = true }
                }
            }
        }
    SideEffect { MomentRingsHolder.current = if (momentsOn) momentRings else null }
    DisposableEffect(Unit) { onDispose { MomentRingsHolder.current = null } }
    // The profile with sources: a picture of a person also wears the outer ring of their mark (board 6).
    if (LaunchFeatures.profileSources) {
        val profileMarks = rememberProfileMarksEntry()
        SideEffect { ProfileMarksHolder.current = profileMarks }
        DisposableEffect(Unit) { onDispose { ProfileMarksHolder.current = null } }
    }
    // The Place tab's root sits at the bottom of the stack for the whole session. Its host holds the session's
    // current home, which the homes sheet, links and Add Home set, so they reach it from here.
    val placeRootEntry =
        remember(backStackEntry) { runCatching { navController.getBackStackEntry(PantopusRoute.Place.path) }.getOrNull() }
    val placeHost: HomeTabHostViewModel? = placeRootEntry?.let { hiltViewModel(it) }
    val currentPlaceHost by rememberUpdatedState(placeHost)
    val placeLinkScope = rememberCoroutineScope()

    // The briefings notice, then (AI assistant phase 2) the one about Suggestions from Pantopus, wait until nothing
    // else is asking: Place or Today on top, not the "Keep this address handy" step nor a plan or post opened by a
    // link. As on iPhone. The Place root draws that step itself, so its host says whether the step is open.
    // "What should we call you?" goes first, as on web, once it's known whether it will ask.
    val topRoute = backStackEntry?.destination?.route
    val placeArrivalOpen = placeHost?.arrivalOpen?.collectAsStateWithLifecycle()?.value == true
    val namePrompt: NamePromptViewModel = hiltViewModel()
    val namePromptDeciding by namePrompt.deciding.collectAsStateWithLifecycle()
    val namePromptForm by namePrompt.form.collectAsStateWithLifecycle()
    // A new account opens on the plan that brought the person, once: the notices and tip cards wait for the answer,
    // and then for the person to leave the plan (a plan on top already holds them back).
    val firstPlan: FirstPlanViewModel = hiltViewModel()
    val firstPlanDeciding by firstPlan.deciding.collectAsStateWithLifecycle()
    val firstPlanId by firstPlan.planId.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { firstPlan.evaluate() }
    // "View insights" from any menu opens over the screen that asked.
    LaunchedEffect(Unit) { OwnInsights.requests.collect { navController.navigate(ChildRoutes.insights(it)) } }
    LaunchedEffect(firstPlanId) {
        val id = firstPlanId ?: return@LaunchedEffect
        // Over the first tab, so Back lands on the app's usual first screen. A link that is opening wins.
        if (DeepLinkRouter.pending.value == null) navController.navigate(PlansRoutes.plan(id)) { launchSingleTop = true }
        firstPlan.opened()
    }
    // A card the reader joined for on screen (cards-next Wave 4.1): the notices and guidance cards wait for a visit
    // outside it.
    val joinedForCard by CardJoinedForOnScreen.showing.collectAsStateWithLifecycle()
    // The first minutes in the app are the person's own: on the first open the notices wait three minutes, and then for
    // the next arrival on Place or Today. That open still asks, since the notice is where notifications are allowed.
    val guidance = LocalGuidance.current
    var pastFirstMinutes by rememberSaveable { mutableStateOf(false) }
    val firstOpen = (guidance?.repository?.state?.collectAsStateWithLifecycle()?.value?.opens ?: 0) < 2
    LaunchedEffect(topRoute, firstOpen) {
        if (!firstOpen || guidance?.repository?.firstMinutesOver() == true) pastFirstMinutes = true
    }
    // With the simpler Today on, nothing lies over the first question of a first visit, nor over an open one.
    val firstVisitHolds = rememberNoticesHeld()
    val drawerBusy = navDrawerState.isOpen || navDrawerState.isAnimationRunning
    val noticesMayShow =
        pastFirstMinutes &&
            // Not over the side menu.
            !drawerBusy &&
            joinedForCard == 0 &&
            !firstVisitHolds &&
            topRoute in NOTICE_ROUTES &&
            !(topRoute == PantopusRoute.Place.path && placeArrivalOpen) &&
            !namePromptDeciding &&
            namePromptForm == null &&
            !firstPlanDeciding &&
            firstPlanId == null
    val briefingNotice: BriefingNoticeViewModel = hiltViewModel()
    BriefingNotice(
        onManage = { navController.navigate(ChildRoutes.SETTINGS_NOTIFICATIONS) },
        mayShow = noticesMayShow,
        viewModel = briefingNotice,
    )
    val briefingNoticeShowing by briefingNotice.preferences.collectAsStateWithLifecycle()
    SuggestionsNotice(waiting = briefingNoticeShowing != null || !noticesMayShow)
    val briefingNoticeChecked by briefingNotice.checked.collectAsStateWithLifecycle()
    val questionOpen by OpenQuestions.open.collectAsStateWithLifecycle()
    SuggestionsWaitForOk(
        quiet =
            guidance?.todayIsQuiet == true &&
                pastFirstMinutes &&
                topRoute == PantopusRoute.Today.path &&
                joinedForCard == 0 &&
                questionOpen == 0 &&
                briefingNoticeChecked &&
                briefingNoticeShowing == null &&
                !namePromptDeciding &&
                namePromptForm == null &&
                !firstPlanDeciding &&
                firstPlanId == null,
        settle = { guidance?.settle() },
    )
    // Guidance cards (founder 2026-11-16) wait while the side menu is open, and on Place and Today until the briefings
    // notice has decided and closed, and while the name question is deciding or open.
    val guidanceNoticesBusy =
        joinedForCard > 0 ||
            (topRoute in NOTICE_ROUTES && firstVisitHolds) ||
            (pastFirstMinutes && briefingNoticeShowing != null) ||
            (pastFirstMinutes && topRoute in NOTICE_ROUTES && !briefingNoticeChecked) ||
            namePromptDeciding ||
            namePromptForm != null ||
            firstPlanDeciding ||
            firstPlanId != null
    SideEffect { guidance?.reportRoot(drawerOpen = drawerBusy, noticesBusy = guidanceNoticesBusy) }

    // Consume pending deep links — when the host activity (or a
    // notification tap) routed a URL or path through DeepLinkRouter,
    // dispatch to the matching screen. Mirrors the iOS T4.1 routing
    // table from `docs/07-frontend-mobile-app.md §9`.
    val pendingDeepLink by DeepLinkRouter.pending.collectAsStateWithLifecycle()
    // Business Mode's way in for links (nav simplification NAV-6): filled in below, once the person's businesses are read.
    val bizLinks = remember { BizLinkHolder() }
    val businessScope = rememberCoroutineScope()
    // Fetches nothing until a chat link needs its direct room's other person.
    val deepLinkChatResolver: DeepLinkChatResolverViewModel = hiltViewModel()
    val aroundYouLinks: AroundYouLinkResolverViewModel = hiltViewModel()
    val aroundLinkChecking by aroundYouLinks.checking.collectAsStateWithLifecycle()
    val assistantLinks: AssistantLinkViewModel = hiltViewModel()
    // A Moment a link named that ended meanwhile: the map says so; from a chat, a line over the chat does.
    val momentUnavailable: () -> Unit = {
        if (DeepLinkRouter.pendingFromChat) {
            Toast.makeText(appContext, MomentsGateViewModel.ENDED, Toast.LENGTH_SHORT).show()
        } else {
            momentsGate.ended()
        }
    }
    val reinventedLink =
        if (pulseReinvented) {
            app.pantopus.android.ui.screens.feed.reinvented.reinventedMomentLink(
                reinventedGate,
                onWatch = { navController.navigate(MomentsRoutes.WATCH) { launchSingleTop = true } },
                onUnavailable = momentUnavailable,
                onOpenAuthor = { link -> navController.navigate(ChildRoutes.pulseAuthor(link)) },
            )
        } else {
            null
        }
    LaunchedEffect(pendingDeepLink) {
        // A personal link or push from outside the app leaves Business Mode first, as `← Back to Personal` does (spec
        // 3.1, lead ruling 2026-12-20); a business link opens in Business Mode below. A tap inside the app stays put.
        if (DeepLinkRouter.pendingFromOutside && pendingDeepLink?.leavesBusinessMode() == true) bizLinks.leave?.invoke()
        // What a link opens comes up in front, never behind an open side menu.
        if (pendingDeepLink != null && navDrawerState.isOpen) navDrawerScope.launch { navDrawerState.close() }
        // Launch cut (2026-09-27): a link into a feature hidden for the first
        // launch opens the existing not-yet-available placeholder instead.
        val cutLink = pendingDeepLink?.takeUnless(DeepLinkRouter::isLaunchAvailable)
        if (cutLink != null) {
            navController.navigate(ChildRoutes.placeholder(launchCutLabel(cutLink)))
            DeepLinkRouter.consume()
            return@LaunchedEffect
        }

        // What was tapped in a chat opens over the chat, so Back returns to it where the person was (founder,
        // 2026-12-24). From anywhere else it opens over its own tab.
        val fromChat = DeepLinkRouter.pendingFromChat
        val overPage = DeepLinkRouter.pendingOverPage

        fun tabFirst(tab: PantopusRoute) {
            if (!fromChat && !overPage) navController.navigateToRootTab(tab)
        }

        // A Plans page from a link or push: the Plans tab with [route] on top, so Back lands on Plans; while the `plans`
        // flag is off, Pulse (Nearby with the Pulse redesign off) instead. Right after a first sign-in the flag isn't
        // known yet, so this waits for it rather than dropping the plan someone was sent.
        suspend fun openPlansLink(route: String) {
            if (DeepLinkRouter.plansAnswer()) {
                tabFirst(PantopusRoute.Plans)
                navController.navigate(route) { launchSingleTop = fromChat }
            } else {
                navController.navigateToRootTab(PantopusRoute.plansOffTab)
            }
        }
        when (val pending = pendingDeepLink) {
            null -> Unit
            is DeepLinkRouter.Destination.Invite -> {
                navController.navigate(ChildRoutes.tokenAccept(pending.token, pending.leaseInvitation))
                DeepLinkRouter.consume()
            }
            // A friend's invite link (pantopus.com/join/…) is for someone new to Pantopus. Signed in, there is nothing to
            // accept: the link just opens the app. It is never a Home invitation, so no invitation screen.
            is DeepLinkRouter.Destination.JoinInvite -> DeepLinkRouter.consume()
            DeepLinkRouter.Destination.Notifications -> {
                navController.navigate(ChildRoutes.NOTIFICATIONS)
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.Feed -> {
                openPulseTab()
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.Home -> {
                navController.navigateToRootTab(PantopusRoute.Place)
                DeepLinkRouter.consume()
            }
            // With the Pulse redesign on, `/nearby` links, pushes and saved state open Pulse (Pulse build S3). With it off a
            // `/nearby` link (the neighborhood milestone push among them) opens "Verified homes nearby", the density window
            // that was the Nearby tab's Neighborhood segment (founder decision 2026-11-07).
            DeepLinkRouter.Destination.Nearby -> {
                if (LaunchFeatures.pulseRedesign) openPulseTab() else navController.navigate(ChildRoutes.VERIFIED_HOMES_NEARBY)
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.PlansTab -> {
                navController.navigateToRootTab(if (DeepLinkRouter.plansEnabled()) PantopusRoute.Plans else PantopusRoute.plansOffTab)
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.Connections -> {
                navController.navigate(pending.tab?.let(ChildRoutes::connections) ?: ChildRoutes.CONNECTIONS)
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.Beacons -> {
                navController.navigate(ChildRoutes.BEACONS_FEED)
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.DiscoverHub -> {
                navController.navigate(ChildRoutes.DISCOVER_HUB)
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.Wallet -> {
                navController.navigate(ChildRoutes.WALLET)
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.PaymentsSettings -> {
                navController.navigate(ChildRoutes.MENU)
                navController.navigate(ChildRoutes.SETTINGS_PAYMENTS)
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.AccountSettings -> {
                navController.navigate(ChildRoutes.MENU)
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.SecurityDevices -> {
                navController.navigate(ChildRoutes.MENU)
                navController.navigate(ChildRoutes.SETTINGS_DEVICES)
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.NotificationSettings -> {
                navController.navigate(ChildRoutes.MENU)
                navController.navigate(ChildRoutes.SETTINGS_NOTIFICATIONS)
                DeepLinkRouter.consume()
            }
            // What Pantopus may learn from, or one preference, over what it remembers; both are left by themselves with their switch off.
            DeepLinkRouter.Destination.MemoryLearning, is DeepLinkRouter.Destination.MemoryPreference -> {
                navController.navigate(ChildRoutes.SETTINGS_MEMORY)
                pending.dealRoute()?.let(navController::openOnce)
                DeepLinkRouter.consume()
            }
            // A Remember card's Open, the assistant's link and the yearly review notification (phase 3 §5.7).
            DeepLinkRouter.Destination.MemorySettings -> {
                navController.navigate(ChildRoutes.MENU)
                navController.navigate(ChildRoutes.SETTINGS_MEMORY)
                DeepLinkRouter.consume()
            }
            // A rule card's Open, the assistant's link and a rule's pause or end notification (phase 3 §18.5).
            DeepLinkRouter.Destination.RulesSettings -> {
                navController.navigate(ChildRoutes.MENU)
                navController.navigate(ChildRoutes.SETTINGS_RULES)
                DeepLinkRouter.consume()
            }
            // A table asked for at a café: its page over Today, or the café's own in Business Mode.
            is DeepLinkRouter.Destination.Table -> {
                tabFirst(PantopusRoute.Today)
                navController.openTable(pending.requestId)
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.BusinessTables -> {
                if (!overPage) bizLinks.business(pending.businessId)?.let { bizLinks.open?.invoke(it, BusinessTab.Home, null, null) }
                navController.openCafeTables(pending.businessId, pending.requestId)
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.HomeWhileAway -> {
                tabFirst(PantopusRoute.Today)
                navController.openAway(pending.tripId)
                DeepLinkRouter.consume()
            }
            // Your week, over Today: the page itself leaves when its switch is off.
            DeepLinkRouter.Destination.YourWeek -> {
                tabFirst(PantopusRoute.Today)
                navController.navigate(TakenCarePages.WEEK) { launchSingleTop = true }
                DeepLinkRouter.consume()
            }
            // A brief or a nudge (push or notification row): the assistant thread over Messages, where its row is, so
            // Back lands on the conversation list. Messages opens fresh, so an earlier assistant thread isn't kept under it.
            // In Business Mode it opens over the business's tab, as any chat (lead ruling L18, 2026-12-21).
            is DeepLinkRouter.Destination.Assistant -> {
                if (!bizLinks.underChat()) navController.navigateToRootTab(PantopusRoute.messagesTab, restoreState = false)
                navController.navigate(
                    ChildRoutes.assistantThread(
                        pending.nudgeId,
                        pending.conversationId,
                        // A launcher shortcut's fixed keys (AI assistant phase 3 §8.4).
                        context = assistantLinks.context(pending.surface),
                        opening = pending.starter?.let { "starter:$it" } ?: pending.compose?.let { "compose:$it" },
                    ),
                )
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.CreateBusiness -> {
                navController.navigate(ChildRoutes.CREATE_BUSINESS)
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.Post -> {
                // An Around you story's post (a public story page's "Open in Pantopus", a notice about it): the Story
                // Reader over Today. Any other post, or no answer in time: its page, as before.
                val storyId = aroundYouLinks.storyForPost(pending.id)
                if (storyId != null) {
                    if (!fromChat) aroundYouLinks.showAroundUnderneath()
                    tabFirst(PantopusRoute.Today)
                    navController.navigate(ChildRoutes.aroundStory(storyId))
                    DeepLinkRouter.completeArrival(pending)
                } else {
                    if (!fromChat) openPulseTab()
                    navController.navigate(ChildRoutes.pulsePost(pending.id)) { launchSingleTop = fromChat }
                }
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.Conversation -> {
                // Chat push taps carry `/chat/<roomId>` (+ optional `name`
                // appended by NotificationDispatcher from the push title).
                // Land on the Messages tab first so Back pops to the chat
                // list, then push the thread itself. In Business Mode it opens over the business's tab instead, so
                // Back returns to the counter (lead ruling L18, 2026-12-21).
                val overBusiness = pending.opensOverBusiness() && bizLinks.underChat()
                if (!overBusiness && !overPage) navController.navigateToRootTab(PantopusRoute.messagesTab)
                // A direct room with one other person opens that person's
                // thread (Report / Block in its details); anything else, or a
                // failed read, opens the room exactly as before.
                val person = pending.id.takeIf { it.isNotBlank() }?.let { deepLinkChatResolver.directCounterpart(it) }
                // That chat is already open there: it stays as it is, its unsent words too.
                if (overBusiness && navController.isOnChat(pending.id, person?.userId)) {
                    DeepLinkRouter.completeArrival(pending)
                    DeepLinkRouter.consume()
                    return@LaunchedEffect
                }
                if (person != null) {
                    val chatRoute =
                        ChildRoutes.chatConversationFromPicker(
                            userId = person.userId,
                            displayName = person.displayName,
                            initials =
                                person.displayName
                                    .split(" ")
                                    .take(2)
                                    .mapNotNull { it.firstOrNull()?.toString() }
                                    .joinToString("")
                                    .uppercase()
                                    .ifEmpty { "?" },
                            verified = false,
                            locality = null,
                        )
                    navController.navigate(
                        ChildRoutes.withArrivalRoom(
                            ChildRoutes.withAvatar(chatRoute, person.avatarUrl),
                            pending.id,
                        ),
                    )
                } else if (pending.id.isNotBlank()) {
                    // A room the Messages list shows under its own name (a Support Train's) opens under it.
                    val display =
                        deepLinkChatResolver.roomName(pending.id)
                            ?: pending.name?.takeIf { it.isNotBlank() }
                            ?: "Conversation"
                    val initials =
                        display
                            .split(" ")
                            .take(2)
                            .mapNotNull { it.firstOrNull()?.toString() }
                            .joinToString("")
                            .uppercase()
                            .ifEmpty { "?" }
                    navController.navigate(
                        ChildRoutes.chatConversationRoom(
                            roomId = pending.id,
                            displayName = display,
                            initials = initials,
                            verified = false,
                        ),
                    )
                }
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.SupportTrain -> {
                // A10.9 (P3.1) — `pantopus://support-trains/:id` now
                // lands on the participant detail. Organizers reach
                // the review queue from the dock overflow on the
                // detail screen, or via the explicit
                // `support-trains/:id/manage` deep link
                // (handled separately). The list goes under a link opened
                // from the tab root, so Back has somewhere known to land;
                // opened from a screen (Notifications), Back returns there.
                if (navController.previousBackStackEntry == null) navController.navigate(ChildRoutes.SUPPORT_TRAINS)
                if (pending.id.isNotBlank()) {
                    navController.navigate(ChildRoutes.supportTrainDetail(pending.id))
                }
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.SupportTrainManage -> {
                // P4.3 / A13.13 — `pantopus://support-trains/:id/manage`
                // lands on the organizer Manage Train surface. Drop the
                // user on the Support Trains list first (from the tab root)
                // so a back-tap pops to a known surface, then push manage.
                if (navController.previousBackStackEntry == null) navController.navigate(ChildRoutes.SUPPORT_TRAINS)
                if (pending.id.isNotBlank()) {
                    navController.navigate(ChildRoutes.manageTrain(pending.id))
                }
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.Gig -> {
                // Launch cut #4 (Open Gigs): the task list is hidden, so a gig
                // link opens its detail over the current tab instead.
                if (LaunchFeatures.openGigs) tabFirst(PantopusRoute.Tasks)
                // `/gigs/new` is the web composer's path: open the native composer.
                if (pending.id == "new") {
                    navController.navigate(ChildRoutes.composeGig(GigsCategory.All.key))
                } else {
                    navController.navigate(ChildRoutes.gigDetail(pending.id))
                }
                DeepLinkRouter.consume()
            }
            // The deal agent's pages open over the tasks; each leaves by itself when its switch is off.
            is DeepLinkRouter.Destination.GigBids, is DeepLinkRouter.Destination.GigBid, is DeepLinkRouter.Destination.GigTalk,
            is DeepLinkRouter.Destination.VisitRequest,
            is DeepLinkRouter.Destination.Deal, DeepLinkRouter.Destination.FindWork, DeepLinkRouter.Destination.PlanWeekend,
            is DeepLinkRouter.Destination.RepeatThis, is DeepLinkRouter.Destination.HandleIt,
            is DeepLinkRouter.Destination.DealRecap,
            -> {
                if (LaunchFeatures.openGigs) tabFirst(PantopusRoute.Tasks)
                pending.dealRoute()?.let(navController::openOnce)
                DeepLinkRouter.consume()
            }
            // About an item: each page leaves by itself when its switch is off.
            is DeepLinkRouter.Destination.ListingOffers, is DeepLinkRouter.Destination.ListingQuestions,
            is DeepLinkRouter.Destination.ListingTalk, DeepLinkRouter.Destination.FindItem, is DeepLinkRouter.Destination.HomeSearch,
            is DeepLinkRouter.Destination.SellWith,
            -> {
                tabFirst(PantopusRoute.Marketplace)
                pending.itemRoute()?.let(navController::openOnce)
                DeepLinkRouter.consume()
            }
            // A held card's page, over the Marketplace while this build has it.
            is DeepLinkRouter.Destination.ListingHandover -> {
                if (LaunchFeatures.marketplace) tabFirst(PantopusRoute.Marketplace)
                navController.openOnce(HandoverPages.handover(pending.id, pending.offerId))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.Listing -> {
                tabFirst(PantopusRoute.Marketplace)
                navController.navigate(ChildRoutes.listingDetail(pending.id))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.HomeDetail -> {
                navController.navigate(ChildRoutes.homeDashboard(pending.id))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.HomeDashboard -> {
                navController.navigate(ChildRoutes.homeDashboard(pending.id))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.HomeTask -> {
                navController.navigate(ChildRoutes.householdTaskDetail(pending.homeId, pending.taskId))
                if (pending.openDueDateEdit) {
                    navController.navigate(ChildRoutes.editHouseholdTask(pending.homeId, pending.taskId, focusDueDate = true))
                }
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.HomeMemberRequests -> {
                navController.navigate(ChildRoutes.homeMembers(pending.id, MembersTab.REQUESTS))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.HomeMembers -> {
                navController.navigate(ChildRoutes.homeMembers(pending.id))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.HomeOwners -> {
                navController.navigate(ChildRoutes.homeOwners(pending.id))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.HomeClaimReview -> {
                navController.navigate(ChildRoutes.homeClaimReview(pending.id, residency = pending.residency))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.HomeOwnersTransfer -> {
                // Push the home's dashboard underneath so a back-tap from
                // the transfer form lands somewhere useful rather than at
                // the empty Home list root.
                navController.navigate(ChildRoutes.homeDashboard(pending.id))
                navController.navigate(ChildRoutes.transferOwnership(pending.id))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.VerifyLandlord -> {
                navController.navigate(ChildRoutes.verifyLandlord(pending.id))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.HomeRecord -> {
                navController.navigate(ChildRoutes.homeRecord(pending.id))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.TaxAppeal -> {
                navController.navigate(ChildRoutes.taxAppeal(pending.homeId))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.ClaimOwnership -> {
                navController.navigate(ChildRoutes.claimOwnership(pending.id))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.VerifyResidency -> {
                navController.navigate(ChildRoutes.verifyResidency(pending.id))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.HomeResidency -> {
                navController.navigate(ChildRoutes.homeResidency(pending.id))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.PostcardVerification -> {
                // A scanned card's code (FASTVERIFY) reaches the screen in memory, never in the route.
                pending.code?.let { ScannedPostcardCode.put(pending.id, it) }
                navController.navigate(ChildRoutes.postcardVerification(pending.id))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.User -> {
                navController.navigate(ChildRoutes.publicProfile(pending.id, tab = pending.tab))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.BeaconProfile -> {
                navController.navigate(ChildRoutes.beaconProfile(pending.handle))
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.VacationHold -> {
                // A14.8 — the Vacation hold screen on the Mail tab, so Back
                // returns to the Mailbox (not the hub home).
                navController.openTabRoot(PantopusRoute.Mail, ChildRoutes.MAILBOX_VACATION)
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.Place -> {
                // Server-sent Place links carry the home id: a Home the person can open becomes the Place tab's
                // root (the section page the push named goes on top); any other Home's dashboard opens on top. A
                // bare link opens the root, and its section for the root's Home (the rate-watch push is exactly
                // `/place?section=money`). iOS parity: the same push lands on the same page.
                val host = currentPlaceHost ?: snapshotFlow { currentPlaceHost }.filterNotNull().first()
                navController.openPlaceLink(host, pending.homeId, pending.slug)
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.MailDay -> {
                // The day editor on the Mail tab, so Back walks back through
                // the drawer view.
                navController.openTabRoot(PantopusRoute.Mail, ChildRoutes.mailDay())
                DeepLinkRouter.consume()
            }
            // ---- B1.6 batch-2 routing seam. The mailbox sub-screens open on
            // the Mail tab so Back walks back through the mailbox, matching
            // VacationHold / MailDay above. ----
            DeepLinkRouter.Destination.Stamps -> {
                navController.openTabRoot(PantopusRoute.Mail, ChildRoutes.STAMPS)
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.MailTask -> {
                navController.openTabRoot(PantopusRoute.Mail, ChildRoutes.mailTask(pending.taskId))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.MailTranslation -> {
                navController.openTabRoot(PantopusRoute.Mail, ChildRoutes.translation(pending.mailId))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.Unboxing -> {
                navController.openTabRoot(PantopusRoute.Mail, ChildRoutes.unboxing(pending.mailId))
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.Earn -> {
                navController.openTabRoot(PantopusRoute.Mail, ChildRoutes.EARN)
                DeepLinkRouter.consume()
            }
            // A mail notification's piece (a special delivery), in the item
            // detail the Mailbox opens, on the Mail tab over the Mailbox. The
            // same piece already on screen stays, so a repeated push never
            // stacks a second copy.
            is DeepLinkRouter.Destination.MailItem -> {
                val top = navController.currentBackStackEntry
                val showing =
                    top?.destination?.route == ChildRoutes.MAILBOX_ITEM_DETAIL &&
                        top.arguments?.getString(MAILBOX_ITEM_DETAIL_MAIL_ID_KEY) == pending.mailId
                if (!showing) navController.openTabRoot(PantopusRoute.Mail, ChildRoutes.mailboxItemDetail(pending.mailId))
                DeepLinkRouter.consume()
            }
            // A card notice (they joined and have it, or its 90 days ended): the card's page on the Mail tab, over the
            // Mailbox showing Sent. The same card already on screen stays.
            is DeepLinkRouter.Destination.MailSentCard -> {
                val top = navController.currentBackStackEntry
                val showing =
                    top?.destination?.route == ChildRoutes.MAILBOX_SENT_CARD &&
                        top.arguments?.getString(MAIL_SENT_CARD_ID_KEY) == pending.id
                if (!showing) {
                    HolidayCardsRepository.announceShowSent()
                    navController.openTabRoot(PantopusRoute.Mail, ChildRoutes.mailboxSentCard(pending.id))
                }
                DeepLinkRouter.consume()
            }
            // "Send this card to someone": the steps of sending one, with that picture chosen, over what is open. Not on the
            // Mail tab, which asks who's holding the phone.
            is DeepLinkRouter.Destination.SendCard -> {
                navController.navigate(ChildRoutes.mailboxCards(pending.design))
                DeepLinkRouter.consume()
            }
            // "Send a card", and that card over it: Back is all the cards.
            is DeepLinkRouter.Destination.Cards -> {
                navController.navigate(ChildRoutes.CARD_SHEET) { launchSingleTop = true }
                pending.slug?.let { slug ->
                    val christmas = slug == CardSheetList.CHRISTMAS
                    navController.navigate(if (christmas) ChildRoutes.mailboxCards(null) else ChildRoutes.cardPage(slug))
                }
                DeepLinkRouter.consume()
            }
            // `/mailbox` ("Your mail is here", the morning summary) — the Mail tab at its Mailbox, at the top of Incoming.
            DeepLinkRouter.Destination.Mailbox -> {
                navController.openTabRoot(PantopusRoute.Mail)
                MailboxRepository.announceMailboxTop(incoming = true)
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.HomeMail -> {
                navController.openTabRoot(PantopusRoute.Mail)
                MailboxRepository.askForHomeMail(true)
                MailboxRepository.announceMailboxTop(incoming = true)
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.NeighborMessage -> {
                navController.navigate(ChildRoutes.neighborMessage(pending.messageId))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.BusinessOwner -> {
                // `?tab=money&payment=`: Money opens that payment once it has loaded.
                if (pending.section == "money") pending.opens?.let { BusinessPaymentWanted.want(pending.businessId, it) }
                // Business Mode (NAV-6): a business the person works in opens in its mode, on the tab and sub-tab the
                // link's section names; anything else opens as it always has.
                // Tapped on Today: only that page, over Today, so the first Back returns there.
                val section = if (overPage) businessSectionRoute(pending.businessId, pending.section, pending.opens) else null
                if (section != null) {
                    navController.navigate(section)
                    DeepLinkRouter.consume()
                    return@LaunchedEffect
                }
                val inMode = bizLinks.business(pending.businessId)
                val landing = inMode?.let { bizLanding(pending.section) }
                if (inMode != null && landing != null && bizLinks.open != null) {
                    bizLinks.open?.invoke(inMode, landing.tab, landing.sub, null)
                    landing.over?.let { over ->
                        overRouteFor(pending.businessId, over, inMode.title, pending.opens)?.let { navController.navigate(it) }
                    }
                    if (pending.section == "catalog" && pending.opens != null) {
                        navController.navigate(ChildRoutes.businessCatalog(pending.businessId, pending.opens))
                    }
                    DeepLinkRouter.consume()
                    return@LaunchedEffect
                }
                navController.navigate(ChildRoutes.businessOwner(pending.businessId))
                // A payment, invoice or verification notice: its section over the owner view, so Back lands on the
                // business (the web opens that dashboard tab).
                when (pending.section) {
                    "payments" -> navController.navigate(ChildRoutes.businessPaymentsOwner(pending.businessId))
                    "invoices" -> navController.navigate(ChildRoutes.businessInvoicesOwner(pending.businessId))
                    "legal" -> navController.navigate(ChildRoutes.businessLegal(pending.businessId))
                    "file" -> navController.navigate(ChildRoutes.businessFile(pending.businessId))
                    "loyalty" -> navController.navigate(ChildRoutes.businessLoyalty(pending.businessId))
                    else -> businessSectionRoute(pending.businessId, pending.section, pending.opens)?.let { navController.navigate(it) }
                }
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.PayCounter -> {
                navController.navigate(PayRoutes.counter(pending.username, pending.coupon, pending.offer))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.PayLink -> {
                navController.navigate(PayRoutes.link(pending.token, pending.coupon, pending.offer))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.ClaimReceipt -> {
                navController.navigate(PayRoutes.claim(pending.token))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.BookPage -> {
                pending.bookingRoute()?.let { navController.navigate(it) }
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.BookOneOff -> {
                navController.navigate(SchedulingRoutes.publicBookingOneOff(pending.token))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.ManageBooking -> {
                navController.navigate(SchedulingRoutes.manageBooking(pending.token))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.BusinessConversation -> {
                // A business inbox notice: the owner view underneath, so Back
                // lands on the business, then the thread acting as the business. In Business Mode: its Inbox tab.
                val inMode = bizLinks.business(pending.businessId)
                if (inMode != null) {
                    bizLinks.open?.invoke(inMode, BusinessTab.Orders, BusinessSub.Inbox, null)
                } else {
                    navController.navigate(ChildRoutes.businessOwner(pending.businessId))
                }
                val display =
                    deepLinkChatResolver.businessCounterpartName(pending.roomId, pending.businessId) ?: "Conversation"
                // Back in Personal meanwhile (no seat there, or a tap): the business's chat doesn't open over it.
                if (inMode != null && !bizLinks.tabsOpen()) {
                    DeepLinkRouter.consume()
                    return@LaunchedEffect
                }
                navController.navigate(
                    ChildRoutes.chatConversationRoom(
                        roomId = pending.roomId,
                        displayName = display,
                        initials = initialsFromName(display),
                        verified = false,
                        asBusinessUserId = pending.businessId,
                    ),
                )
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.BusinessProfile -> {
                navController.navigate(
                    ChildRoutes.businessProfile(
                        pending.businessId,
                        review = pending.review,
                        source = pending.source,
                        opening =
                            StorefrontOpening(
                                itemId = pending.itemId,
                                bag = pending.openBag,
                                offerDeliveryId = pending.offerDeliveryId,
                                prefill = pending.prefill,
                                pickupAt = pending.pickupAt,
                                suggested = SuggestedOrder(pending.placeId, pending.seenCents).takeIf { pending.isSuggested },
                            ),
                    ),
                )
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.BusinessListing -> {
                // Its card is on the business map; while the map is off for the person, the list of businesses. Right after a
                // first sign-in the switch isn't known yet, so this waits for it rather than dropping the place.
                navController.navigate(
                    if (businessMapGate.linkAnswer()) {
                        ChildRoutes.businessMap(BusinessMapOpening.Link(pending.listingId, pending.point))
                    } else {
                        ChildRoutes.DISCOVER_BUSINESSES
                    },
                )
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.Order -> {
                // A notice for the pass already on screen adds nothing to it: it follows its order by itself.
                val open = navController.currentBackStackEntry
                val here =
                    open?.destination?.route == ChildRoutes.ORDER_TRACKER &&
                        open.arguments?.getString(ORDER_TRACKER_ID_KEY) == pending.orderId
                if (!here) navController.navigate(ChildRoutes.orderTracker(pending.orderId))
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.MyOrders -> {
                navController.navigate(ChildRoutes.PICKUP_ORDERS)
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.ActivityHub -> {
                navController.navigate(
                    if (pending.segment == DeepLinkRouter.Destination.ActivityHub.ALL) {
                        ChildRoutes.MY_ORDERS_ALL
                    } else {
                        ChildRoutes.myOrders(ActivitySegment.of(pending.segment))
                    },
                )
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.Dispatch -> {
                // "What do you need?" (Track A 2A): the server answers it for whoever opens it.
                navController.navigate(ChildRoutes.dispatch(pending.dispatchId, pending.businessId))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.BusinessOrder -> {
                // "New order #P-104" (NAV-6): Business Mode → Orders → Orders, on that order. Its card in a chat: over the chat.
                val inMode = if (fromChat || overPage) null else bizLinks.business(pending.businessId)
                if (inMode != null) {
                    bizLinks.open?.invoke(inMode, BusinessTab.Orders, BusinessSub.Orders, pending.orderId)
                } else {
                    navController.navigate(ChildRoutes.businessOrders(pending.businessId, pending.orderId))
                }
                DeepLinkRouter.consume()
            }
            // Crew Day: an invitation, the person's own visit, their list, or asking for a day.
            is DeepLinkRouter.Destination.CrewDayInvitation -> {
                navController.openCrewDayInvitation(pending.code, pending.via)
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.CrewDayVisit -> {
                navController.openCrewDayVisit(pending.bookingId)
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.MyCrewDays -> {
                navController.navigate(CrewDayRoutes.MINE) { launchSingleTop = true }
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.AskForCrewDay -> {
                navController.openAskForCrewDay(pending.crewId)
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.DispatchCrewDay -> {
                // An old group day: its own page, as from one of its requests.
                navController.navigate(ChildRoutes.crewDay(pending.groupId, pending.businessId))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.CrewDayBoard -> {
                // The crew's day, over Business Mode's Orders and Crew Days, then the home the notice is about over it.
                val inMode = if (fromChat || overPage) null else bizLinks.business(pending.businessId)
                navController.openCrewDayBoard(pending.businessId, pending.dayId, pending.homeId) {
                    if (inMode != null) bizLinks.open?.invoke(inMode, BusinessTab.Orders, BusinessSub.CrewDays, null)
                }
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.PosConnected -> {
                // Square's or Shopify's page came back over the catalog that began it, which finishes it. An app that was
                // ended meanwhile opens that catalog again.
                posReturns.cameBack(
                    PosReturn(pending.businessId, pending.provider, pending.connected, pending.ticket, pending.code),
                )
                val open = navController.currentBackStackEntry
                val here =
                    open?.destination?.route in setOf(ChildRoutes.BUSINESS_CATALOG, ChildRoutes.BUSINESS_OWNER) &&
                        open?.arguments?.getString(ChildRoutes.BUSINESS_OWNER_ID_KEY) == pending.businessId
                if (!here) navController.navigate(ChildRoutes.businessCatalog(pending.businessId))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.BusinessPage -> {
                // C4 — `pantopus://b/:username/:slug` keeps the slug so the
                // named custom page opens, matching RN's `?pageSlug=` redirect.
                navController.navigate(
                    ChildRoutes.businessProfilePage(pending.businessId, pending.pageSlug),
                )
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.EditBusinessPage -> {
                navController.navigate(ChildRoutes.editBusinessPage(pending.businessId))
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.ViewAs -> {
                navController.navigate(ChildRoutes.VIEW_AS)
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.WaitingRoom -> {
                // Drop the home dashboard underneath so a back-tap from the
                // waiting room lands on the home, mirroring HomeOwnersTransfer.
                navController.navigate(ChildRoutes.homeDashboard(pending.homeId))
                navController.navigate(ChildRoutes.waitingRoom(pending.homeId))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.OwnerNotice -> {
                navController.navigate(ChildRoutes.ownerNotice(pending.homeId, pending.claimId)) { launchSingleTop = true }
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.TodayTab -> {
                navController.navigateToRootTab(PantopusRoute.Today)
                DeepLinkRouter.consume()
            }
            // An Around you story (a briefing's "Top local briefs", a notice, a /news page tapped in the app): the Story
            // Reader over Today, so Back lands on Today.
            is DeepLinkRouter.Destination.AroundStory -> {
                if (!fromChat) aroundYouLinks.showAroundUnderneath()
                tabFirst(PantopusRoute.Today)
                navController.navigate(ChildRoutes.aroundStory(pending.key))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.HubToday -> {
                // Morning/Evening Briefing push → the stored delivery, not just
                // the live `/api/hub/today` snapshot.
                navController.navigate(
                    ChildRoutes.todayDetail(pending.briefingDeliveryId, pending.kind),
                )
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.MonthlyReceipt -> {
                // `monthly_receipt` push → profile with the receipt expanded.
                navController.navigate(ChildRoutes.profile(tab = "receipt"))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.BookingDetail -> {
                navController.navigate(SchedulingRoutes.bookingDetail(pending.bookingId, pending.ownerKind, pending.ownerId))
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.MyPackages -> {
                navController.navigate(SchedulingRoutes.MY_PACKAGES)
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.MyBookings -> {
                navController.navigate(SchedulingRoutes.MY_BOOKINGS)
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.InvoiceDetail -> {
                navController.navigate(ChildRoutes.invoiceDetail(pending.invoiceId))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.Saved -> {
                navController.navigate(ChildRoutes.saved(pending.category))
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.CreatorInbox -> {
                navController.navigate(ChildRoutes.CREATOR_INBOX)
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.FanInbox -> {
                navController.navigate(ChildRoutes.fanInbox(pending.personaId))
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.CreatorAudienceMembers -> {
                navController.navigate(ChildRoutes.CREATOR_AUDIENCE_MEMBERS)
                DeepLinkRouter.consume()
            }
            // Plans: a plan link (a push, or one of its buttons' failure notices) opens the Plans tab with the plan on
            // top, so Back lands on Plans; while the `plans` flag is off it opens Pulse (Nearby with the Pulse redesign
            // off) instead.
            is DeepLinkRouter.Destination.Plan -> {
                openPlansLink(PlansRoutes.plan(pending.id, invite = pending.invite, open = pending.open, spot = pending.spot))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.PlanRequests -> {
                openPlansLink(PlansRoutes.requests(pending.id))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.PlanGuests -> {
                openPlansLink(PlansRoutes.guests(pending.id))
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.PlanCheck -> {
                openPlansLink(PlansRoutes.check(pending.id))
                DeepLinkRouter.consume()
            }
            DeepLinkRouter.Destination.NewPlan -> {
                openPlansLink(PlansRoutes.host())
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.NewPlanAgreed -> {
                openPlansLink(PlansRoutes.host(agreed = pending.messageId))
                DeepLinkRouter.consume()
            }
            // Moments: bare `/moments` selects the Moments tab; `/moments/:id` (and `/moment/:id`) plays that Moment
            // over the Moments tab, so Back lands on the map; one that ended or can't be seen any more leaves the map
            // saying so. While the `moments` flag is off both are dropped.
            DeepLinkRouter.Destination.Moments -> {
                if (DeepLinkRouter.momentsAnswer()) {
                    navController.navigateToRootTab(if (pulseReinvented) PantopusRoute.momentsOffTab else PantopusRoute.Moments)
                }
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.Moment -> {
                if (DeepLinkRouter.momentsAnswer()) {
                    // "Pulse, reinvented": every Moment is in Pulse while its switch is on, so the link plays it over Pulse.
                    tabFirst(if (pulseReinvented) PantopusRoute.momentsOffTab else PantopusRoute.Moments)
                    if (reinventedLink != null) {
                        reinventedLink(pending.id)
                    } else if (momentsGate.queue(pending.id)) {
                        navController.navigate(MomentsRoutes.WATCH) { launchSingleTop = true }
                    } else {
                        momentUnavailable()
                    }
                }
                DeepLinkRouter.consume()
            }
            is DeepLinkRouter.Destination.ResetPassword,
            is DeepLinkRouter.Destination.VerifyEmail,
            is DeepLinkRouter.Destination.Unknown,
            -> {
                DeepLinkRouter.consume()
            }
        }
    }

    LaunchedEffect(navDrawerState.targetValue) {
        if (navDrawerState.targetValue == DrawerValue.Open) {
            toPayBadge.refresh()
            rewardsGate.refresh()
        }
    }
    // The side menu's switcher: this account's Homes and Businesses, and the one it was on.
    val switcher: NavigationDrawerSwitcherViewModel = hiltViewModel()
    val switcherState by switcher.state.collectAsStateWithLifecycle()
    var drawerSwitcherOpen by remember { mutableStateOf(false) }
    // After a start without a connection, or a read that failed, they are read once the phone is back online or the menu
    // opens: its "Open <Business>" chip and Needs you don't wait for the next launch. The kept business stays closed (L36).
    LaunchedEffect(online, navDrawerState.targetValue) { if (online) switcher.readMissing() }
    // A business kept from last time shows its menu only once Business Mode is open (R6); until then, Personal.
    // A Home's lasts while its pages are open (December 26): Back past them, or another tab, and it is Personal again.
    // Not over Messages, whose Back returns to them.
    val onHomePages = topRoute != null && (onMessages || navController.isOnBackStack(ChildRoutes.HOME_DASHBOARD))
    val drawerContext =
        (switcherState.context as? NavigationDrawerContext.Personal)?.let { NavigationDrawerContext.Personal(name = currentHandle) }
            ?: switcherState.context.takeUnless {
                (it is NavigationDrawerContext.Business && !navController.isOnBackStack(ChildRoutes.BIZ_HOME)) ||
                    (it is NavigationDrawerContext.Home && !onHomePages)
            }
            ?: NavigationDrawerContext.Personal(name = currentHandle)
    LaunchedEffect(switcherState.context, onHomePages) {
        if (switcherState.context !is NavigationDrawerContext.Home || onHomePages) return@LaunchedEffect
        // Its overview is opening right after the pick; a launch, or a way out, has none a moment later either.
        delay(HOME_MENU_SETTLE_MS)
        switcher.pick(NavigationDrawerSwitchChoice.Personal)
    }
    // The switcher folds back up whenever the menu closes.
    LaunchedEffect(navDrawerState.isClosed) { if (navDrawerState.isClosed) drawerSwitcherOpen = false }
    // Nav simplification (spec 2.1, 2.2): Active now, "Open <Business>", Needs you's live rows and the Create or ask
    // sheet, all from lists the app already reads; each is drawn only while its count is above zero.
    val navSimple: NavSimplificationViewModel = hiltViewModel()
    val navSummary by navSimple.summary.collectAsStateWithLifecycle()
    val businessPending by navSimple.pending.collectAsStateWithLifecycle()
    val businessWaiting by navSimple.waiting.collectAsStateWithLifecycle()
    val readyRewards by navSimple.readyRewards.collectAsStateWithLifecycle()
    val supportTrainActive by navSimple.supportTrainActive.collectAsStateWithLifecycle()
    val lastBusiness by navSimple.lastBusiness.collectAsStateWithLifecycle()
    val businessIds = switcherState.businesses.map { it.id }
    val currentBusinessIds by rememberUpdatedState(businessIds)
    LaunchedEffect(navDrawerState.targetValue, businessIds) {
        if (navDrawerState.targetValue == DrawerValue.Open) navSimple.refresh(businessIds)
    }
    LaunchedEffect(businessIds) { navSimple.refresh(businessIds) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { navSimple.refresh(currentBusinessIds) }
    // Today and a business's Home show the counts: read again when the person comes back to one of them.
    val onCounts = topRoute == PantopusRoute.Today.path || topRoute == ChildRoutes.BIZ_HOME
    LaunchedEffect(onCounts) { if (onCounts) navSimple.returned(currentBusinessIds) }
    // The simpler Today (`taken_care_of`, founder 2026-12-24): off, everything below is as it was.
    val takenCare = rememberTakenCareHost(navController, menuOpen = navDrawerState.targetValue == DrawerValue.Open)
    var createOpen by rememberSaveable { mutableStateOf(false) }
    val openShop: () -> Unit = { navController.navigate(ChildRoutes.ORDER_BOOK_SHOP) { launchSingleTop = true } }
    val createAskEntry = remember(navController) { CreateAskEntry(openShop = openShop, openCreate = { createOpen = true }) }
    SideEffect { if (CreateAskEntryHolder.current != createAskEntry) CreateAskEntryHolder.current = createAskEntry }
    DisposableEffect(Unit) { onDispose { CreateAskEntryHolder.current = null } }
    // A personal link or push opened before the kept business was read again: that business comes back as Personal.
    var personalLinkFirst by rememberSaveable { mutableStateOf(false) }
    // A business, opened from the menu's chip, the switcher, the Create sheet or Needs you: its overview over Place and
    // the menu's rows its own, as the switcher has opened it since December 3.
    // Business Mode (nav simplification spec 3.1–3.2, R5, R6): picking a business pushes its five tabs over the screen
    // the person was on and the business bar takes the Personal bar's place; `← Back to Personal` pops them again.
    val openBusinessTab: (NavigationDrawerSwitchTarget, BusinessTab, BusinessSub?, String?) -> Unit = { target, tab, sub, orderId ->
        // That was about the kept one, not about one asked for since.
        personalLinkFirst = false
        switcher.pick(NavigationDrawerSwitchChoice.Business(target))
        navSimple.opened(target.id)
        navDrawerScope.launch { navDrawerState.close() }
        // Another business's tabs go first, so Back never mixes two businesses; this one's stay where they were left.
        if (navController.bizTabsOf() != target.id) {
            navController.closeBizTabs()
            navController.navigate(ChildRoutes.bizTab(target.id, BusinessTab.Home))
        }
        navController.openBizTab(target.id, tab, sub, orderId)
    }
    val openBusiness: (NavigationDrawerSwitchTarget) -> Unit = { target -> openBusinessTab(target, BusinessTab.Home, null, null) }
    val bizContext = switcherState.context as? NavigationDrawerContext.Business
    val bizAccess = switcherState.contextAccess
    // A cold launch reopens Business Mode only once the existing access read says the person still may (R6); while
    // it loads, or on any failure, the app is Personal. A link that is opening goes first. A start too slow for it, or a
    // failed read, leaves this launch Personal, and the business is still the one kept: the next launch tries again
    // (lead ruling L36, 2026-12-21). The wait is for both reads together, the businesses and the access.
    var bizReopened by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        delay(BIZ_LINK_WAIT_MS)
        bizReopened = true
    }
    // The launch is still as it opened: once the person has gone anywhere, no business opens over it.
    val asItOpened: () -> Boolean = {
        navController.currentDestination?.route == (if (todayReached) openingTab else PantopusRoute.Place).path &&
            !navDrawerState.isOpen && !createOpen
    }
    // What the person may open there decides the tabs; read whenever a business is picked or kept from last time, and
    // again once the phone is back online if that read failed.
    LaunchedEffect(bizContext?.id) { if (bizContext != null) switcher.loadAccess() }
    LaunchedEffect(online) { if (online && bizContext != null && switcherState.contextAccessFailed) switcher.loadAccess() }
    // It may have changed while the app was away: the tabs follow the read.
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { if (bizContext != null) switcher.loadAccess() }
    // That later read brings the tabs up to date; it never opens the business over what the person does by then.
    LaunchedEffect(switcherState.contextAccessFailed) { if (bizContext != null && switcherState.contextAccessFailed) bizReopened = true }
    // No longer on that business's team: back to Personal.
    LaunchedEffect(bizContext?.id, bizAccess) {
        if (bizContext != null && bizAccess != null && !bizAccess.hasAccess) {
            switcher.pick(NavigationDrawerSwitchChoice.Personal)
            navController.closeBizTabs()
        }
    }
    val onBizTabs = navController.isOnBackStack(ChildRoutes.BIZ_HOME)
    val inBusinessMode = bizContext != null && onBizTabs
    // A link opened Business Mode before the person's businesses could be read: they are read again, now and as the person
    // goes on, for the business's name and logo.
    LaunchedEffect(topRoute, bizAccess?.hasAccess) {
        if (inBusinessMode && bizAccess?.hasAccess == true && !switcherState.businessesLoaded) switcher.readMissingNext()
    }
    // Read, and that business isn't among them: back to Personal.
    LaunchedEffect(switcherState.businessesLoaded) {
        val stillOpen = switcherState.businessesLoaded && navController.isOnBackStack(ChildRoutes.BIZ_HOME)
        if (stillOpen && switcher.state.value.context !is NavigationDrawerContext.Business) navController.closeBizTabs()
    }
    LaunchedEffect(switcherState.businessesLoaded, bizContext?.id) {
        if (switcherState.businessesLoaded && bizContext == null) personalLinkFirst = false
    }
    LaunchedEffect(bizContext?.id, bizAccess?.hasAccess) {
        val id = bizContext?.id ?: return@LaunchedEffect
        if (personalLinkFirst) {
            personalLinkFirst = false
            bizReopened = true
            switcher.pick(NavigationDrawerSwitchChoice.Personal)
            return@LaunchedEffect
        }
        if (bizReopened || bizAccess?.hasAccess != true) return@LaunchedEffect
        // A chat link waits for the business and opens over it (L18).
        val linkFirst = DeepLinkRouter.pending.value?.opensOverBusiness() == false
        navController.currentBackStackEntryFlow.first()
        if (!linkFirst && asItOpened()) navController.navigate(ChildRoutes.bizTab(id, BusinessTab.Home))
        bizReopened = true
    }
    val leaveBusiness: () -> Unit = {
        switcher.pick(NavigationDrawerSwitchChoice.Personal)
        navDrawerScope.launch { navDrawerState.close() }
        navController.closeBizTabs()
    }
    val leaveForLink: () -> Unit = {
        val tabsOpen = navController.isOnBackStack(ChildRoutes.BIZ_HOME)
        when {
            // A launch that stayed Personal has nothing to leave, and forgets nothing.
            bizReopened && !tabsOpen -> Unit
            // After Android ended the app its tabs are back before the business is read again.
            bizContext != null || tabsOpen -> {
                bizReopened = true
                leaveBusiness()
            }
            !switcherState.businessesLoaded -> personalLinkFirst = true
        }
    }
    SideEffect {
        bizLinks.lists = switcher.state
        bizLinks.open = openBusinessTab
        bizLinks.refresh = switcher::refresh
        bizLinks.leave = leaveForLink
        bizLinks.stayPersonal = { bizReopened = true }
        bizLinks.tabsOpen = { navController.isOnBackStack(ChildRoutes.BIZ_HOME) }
        bizLinks.settled =
            bizReopened || !switcher.keptOnBusiness() || (switcherState.businessesLoaded && bizContext == null)
    }
    // The tab lit on the business bar: the one open, under whatever is on top (a tab can come back with a screen on it).
    val litBizTab = remember(backStackEntry) { navController.bizTabOverHome() ?: BusinessTab.Home }
    val chipBusiness = switcherState.businesses.singleOrNull() ?: switcherState.businesses.firstOrNull { it.id == lastBusiness }
    val ownerChip =
        when {
            switcherState.businesses.isEmpty() -> null
            chipBusiness != null ->
                NavigationDrawerOwnerChip("Open ${chipBusiness.title}", businessPending[chipBusiness.id] ?: 0) {
                    openBusiness(chipBusiness)
                }
            // Two or more and none opened yet on this phone: the switcher lists them.
            else ->
                NavigationDrawerOwnerChip(
                    "${switcherState.businesses.size} businesses",
                    switcherState.businesses.sumOf { businessPending[it.id] ?: 0 },
                ) {
                    drawerSwitcherOpen = true
                    switcher.refresh()
                }
        }
    val activeNow =
        activeNowWords(navSummary, toPayCount)?.let { (words, total) ->
            NavigationDrawerActiveNow(words, total) {
                navDrawerScope.launch { navDrawerState.close() }
                navController.navigate(ChildRoutes.myOrders(ActivitySegment.Active))
            }
        }
    // Needs you's live rows on Today (spec 2.1), and whether everything they come from has answered.
    val owedBills by navSimple.owed.collectAsStateWithLifecycle()
    val countsKnownFor by navSimple.knownFor.collectAsStateWithLifecycle()
    val liveRowsKnown = switcherState.businessesLoaded && countsKnownFor == businessIds && owedBills.size == toPayCount
    val liveRows =
        todayLiveRows(
            businesses = switcherState.businesses,
            newOrders = businessPending,
            summary = navSummary,
            toPay = toPayCount,
            owed = owedBills,
            routes =
                TodayLiveRowRoutes(
                    // One tap into Business Mode, on its Orders tab.
                    onBusinessOrders = { openBusinessTab(it, BusinessTab.Orders, BusinessSub.Orders, null) },
                    onOrder = { navController.navigate(ChildRoutes.orderTracker(it)) },
                    onActive = { navController.navigate(ChildRoutes.myOrders(ActivitySegment.Active)) },
                    onToPay = { navController.navigate(ChildRoutes.RECEIVED_INVOICES) },
                    onBookings = { navController.navigate(ChildRoutes.myOrders(ActivitySegment.Bookings)) },
                ),
        )
    // What do you need? (Track A) while the server has it on for the person: "Find help or quotes" asks it.
    val dispatchOnForCreate = guidance?.repository?.state?.collectAsStateWithLifecycle()?.value?.dispatch == true
    val findHelp: () -> Unit = {
        navController.navigate(
            when {
                dispatchOnForCreate -> ChildRoutes.dispatchAsk(null)
                // Order, book & shop, as every other door (L17); it is Search without the business directory.
                else -> ChildRoutes.ORDER_BOOK_SHOP
            },
        )
    }
    val startPlan: () -> Unit = {
        navController.navigateToRootTab(PantopusRoute.Plans)
        navController.navigate(PlansRoutes.host())
    }
    // Where a screen named by a search opens ("my receipts"): over the search, so Back is its results.
    val goToRoutes =
        GoToRoutes(
            opens = { place -> routeForGoTo(place) != null || linkForGoTo(place)?.let(DeepLinkRouter::opensInApp) == true },
            onOpen = { place ->
                val route = routeForGoTo(place)
                val homeId = place.homeId
                when {
                    place.key == "new_post" -> navController.navigate(ChildRoutes.newPost(pulseReinvented))
                    // Today at that home, on its pickup editor: the days are set and read there.
                    place.key == "pickup_days" && homeId != null -> openPickupEditor(homeId)
                    route != null -> navController.navigate(route)
                    else -> linkForGoTo(place)?.let(DeepLinkRouter::handle)
                }
            },
            onAsk = { navController.navigate(askInOwnWordsRoute()) },
        )
    val cardsForAnyDay by christmasCards.hasSheet.collectAsStateWithLifecycle()
    val sendCard: () -> Unit = { navController.navigate(ChildRoutes.CARD_SHEET) { launchSingleTop = true } }
    // Post a task (Open Gigs, launch cut #4): the composer a `/gigs/new` link opens.
    val postTask = ({ navController.navigate(ChildRoutes.composeGig(GigsCategory.All.key)) }).takeIf { LaunchFeatures.openGigs }
    // "Are you 18 or older?", over any screen, while a task's post, bid or acceptance waits for the answer.
    GigAdultAskHost()
    // A booking left unpaid that couldn't be let go, over any screen.
    HeldBookingHost(onMyBookings = { navController.navigate(SchedulingRoutes.MY_BOOKINGS) { launchSingleTop = true } })
    if (createOpen) {
        CreateAskSheet(
            options =
                CreateAskOptions(
                    onPostPulse = { navController.navigate(ChildRoutes.newPost(pulseReinvented)) },
                    onPostMoment = ({ navController.navigate(MomentsRoutes.compose()) }).takeIf { momentsOn || pulseReinvented },
                    onStartPlan = startPlan.takeIf { plansFlags.plans },
                    onSendCard = sendCard.takeIf { cardsForAnyDay },
                    onPostTask = postTask,
                    onFindHelp = findHelp,
                    findHelpMatches = dispatchOnForCreate,
                    ownerBusiness = chipBusiness?.title,
                    onSwitchToBusiness = chipBusiness?.let { business -> { openBusiness(business) } },
                ),
            onDismiss = { createOpen = false },
        )
    }
    // Each opening, and each Home or Business picked: what the person may open there decides its rows.
    LaunchedEffect(navDrawerState.targetValue, switcherState.context.accessKey()) {
        if (navDrawerState.targetValue == DrawerValue.Open) switcher.loadAccess()
    }

    ModalNavigationDrawer(
        drawerState = navDrawerState,
        gesturesEnabled = navDrawerState.isOpen,
        drawerContent = {
            NavigationDrawer(
                context = drawerContext,
                onSelect = { destination ->
                    navDrawerScope.launch { navDrawerState.close() }
                    // "Post or ask" is the Create or ask sheet, over the screen the menu was opened on.
                    if (destination == NavigationDrawerDestination.PostOrAsk) {
                        createOpen = true
                        return@NavigationDrawer
                    }
                    val route =
                        when {
                            // At zero, My Homes reads "Add your home" and My Businesses "List your business" (spec 2.2).
                            destination == NavigationDrawerDestination.MyHomes && switcherState.hasNoHome ->
                                ChildRoutes.ADD_HOME
                            destination == NavigationDrawerDestination.MyBusinesses &&
                                switcherState.businessesLoaded &&
                                switcherState.businesses.isEmpty() ->
                                ChildRoutes.CREATE_BUSINESS
                            else -> routeForDrawer(destination, drawerContext)
                        }
                    // The Mailbox rows switch to the Mail tab, whose top screen is the Mailbox.
                    if (route == PantopusRoute.Mail.path) navController.openTabRoot(PantopusRoute.Mail) else navController.navigate(route)
                },
                // The pill's switcher (founder, 2026-12-03): a Home or Business opens its overview over Place and the
                // menu's rows become its own; Personal returns to Place. The person's own profile is the Profile tab's.
                onSwitch = { choice ->
                    switcher.pick(choice)
                    drawerSwitcherOpen = false
                    navDrawerScope.launch { navDrawerState.close() }
                    // Leaving Business Mode for Personal or a Home closes the business's tabs first.
                    if (choice !is NavigationDrawerSwitchChoice.Business) navController.closeBizTabs()
                    when (choice) {
                        NavigationDrawerSwitchChoice.Personal -> navController.openTabRoot(PantopusRoute.Place)
                        is NavigationDrawerSwitchChoice.Home -> {
                            navController.openTabRoot(PantopusRoute.Place)
                            navController.navigate(ChildRoutes.homeDashboard(choice.target.id))
                        }
                        // A business opens Business Mode (spec 3.1).
                        is NavigationDrawerSwitchChoice.Business -> openBusiness(choice.target)
                        NavigationDrawerSwitchChoice.AddHome -> navController.navigate(ChildRoutes.ADD_HOME)
                        NavigationDrawerSwitchChoice.AddBusiness -> navController.navigate(ChildRoutes.CREATE_BUSINESS)
                    }
                },
                // "Back to Place": Your Place, the Place tab's root, and the menu back on Personal.
                onBackToHub = {
                    switcher.pick(NavigationDrawerSwitchChoice.Personal)
                    navDrawerScope.launch { navDrawerState.close() }
                    navController.openTabRoot(PantopusRoute.Place)
                },
                switcher =
                    NavigationDrawerSwitcher(
                        open = drawerSwitcherOpen,
                        onOpenChange = { open ->
                            drawerSwitcherOpen = open
                            if (open) switcher.refresh()
                        },
                        personalName = currentHandle,
                        homes = switcherState.homes,
                        businesses = switcherState.businesses,
                        homesLoaded = switcherState.homesLoaded,
                        businessesLoaded = switcherState.businessesLoaded,
                        personalPictureUrl = currentPictureUrl,
                        newOrders = businessPending,
                    ),
                // Above Manage while cards are open: the card flow on the Mail tab.
                personalLeadingRow =
                    if (christmasCardsOpen && !christmasRowHidden) {
                        {
                            ChristmasMenuRow(
                                onOpen = {
                                    navDrawerScope.launch { navDrawerState.close() }
                                    openChristmasCards()
                                },
                                // Once only thank-you cards are open, the row says so (cards-next Wave 5).
                                entry = thankYouOnly?.entry ?: "Send a Christmas card",
                                until = thankYouOnly?.let(::thankYouUntil) ?: "Until December 31",
                                onHide = {
                                    ChristmasMenuRowHidden.hide(appContext)
                                    christmasRowHidden = true
                                },
                            )
                        }
                    } else {
                        null
                    },
                toPayCount = toPayCount,
                access = switcherState.contextAccess,
                businessMap = businessMapOn,
                rewards = rewardsOn,
                counts =
                    NavigationDrawerPersonalCounts(
                        activity = (navSummary?.pickups?.size ?: 0) + readyRewards,
                        // With one waiting or in review the row stays My Homes, whose list says where it stands.
                        homes = switcherState.homes.size.takeIf { switcherState.homesLoaded && !switcherState.homeInReview },
                        businesses = switcherState.businesses.size.takeIf { switcherState.businessesLoaded },
                        supportTrainActive = supportTrainActive,
                        // Its row shows while the switch is on; the number only above zero, and not while paused.
                        takenCare = takenCare.menuCount,
                    ),
                ownerChip = ownerChip,
                activeNow = activeNow,
                // "● Open for orders · Live page ↗" under the business's name (spec 3.3).
                business =
                    (drawerContext as? NavigationDrawerContext.Business)?.let { context ->
                        val access = switcherState.contextAccess
                        NavigationDrawerBusinessState(
                            orders = access?.ordersNow,
                            published = access?.isPublished ?: switcherState.businesses.firstOrNull { it.id == context.id }?.isPublished,
                            onOpenLivePage = {
                                navDrawerScope.launch { navDrawerState.close() }
                                navController.navigate(ChildRoutes.businessProfile(context.id))
                            },
                        )
                    },
                onBackToPersonal =
                    when {
                        inBusinessMode -> leaveBusiness
                        // Out of a Home: Your Place, the Place tab's root.
                        drawerContext is NavigationDrawerContext.Home -> {
                            {
                                switcher.pick(NavigationDrawerSwitchChoice.Personal)
                                navDrawerScope.launch { navDrawerState.close() }
                                navController.openTabRoot(PantopusRoute.Place)
                            }
                        }
                        else -> null
                    },
            )
        },
    ) {
        Scaffold(
            // The Moments viewer and camera stand on black, the strip behind the status bar included. On a phone with
            // no camera cutout that strip is this container, so a screen's band color (the profile's sky) shows there.
            containerColor =
                if (backStackEntry?.destination?.route in MomentsRoutes.fullScreen) {
                    PantopusColors.momentStage
                } else {
                    CutoutBand.color ?: MaterialTheme.colorScheme.background
                },
            topBar = {
                val route = backStackEntry?.destination?.route
                // The simpler Today says it itself, with the time its page is from.
                if (!online && route in SAVED_PAGE_OFFLINE_STRIP_ROUTES && !takenCare.saysOffline(route)) {
                    OfflineBannerHost(isOffline = true, modifier = Modifier.statusBarsPadding()) { }
                }
            },
            bottomBar = bottomBar@{
                if (!showsTabBar) {
                    // The chat's composer color, or the card desk, runs on under the system navigation area; under the
                    // Moments viewer and camera, the stage's black does.
                    val under =
                        when (backStackEntry?.destination?.route) {
                            in MomentsRoutes.fullScreen -> PantopusColors.momentStage
                            ChildRoutes.MAILBOX_CARDS, ChildRoutes.CARD_SHEET -> PantopusColors.cardDesk
                            ChildRoutes.CARD_PAGE -> PantopusColors.tableNight
                            else -> PantopusColors.appSurface
                        }
                    Spacer(
                        Modifier
                            .fillMaxWidth()
                            .background(under)
                            .navigationBarsPadding(),
                    )
                    return@bottomBar
                }
                // Business Mode: the business's tabs in the Personal bar's place (spec 3.2, NAV-5).
                if (inBusinessMode) {
                    val id = bizContext?.id.orEmpty()
                    BusinessModeBar(
                        tabs = businessTabs(bizAccess),
                        lit = litBizTab,
                        badges = mapOf(BusinessTab.Orders to (businessPending[id] ?: 0)),
                        onSelect = { tab -> navController.openBizTab(id, tab) },
                    )
                    return@bottomBar
                }
                PantopusBottomBar(
                    selected = litTab,
                    badges = badges,
                    dots = dots,
                    tabs = barTabs,
                    away = (tabBarSlides && tabBarScroll.isAway) || momentsBarAway,
                    christmasMail = christmasCardsOpen && isChristmasMailSeason(ChristmasToday.date()),
                    onSelect = { target ->
                        ScreenTiming.tabTapped(target.path.substringAfterLast('/'))
                        if (target == currentRoute) {
                            if (target == PantopusRoute.Place && navController.currentDestination?.route == PantopusRoute.Place.path) {
                                placeReselects.tryEmit(Unit)
                            }
                            // Today tapped again on its own page: back to the top, as Place does.
                            if (target == PantopusRoute.Today && navController.currentDestination?.route == PantopusRoute.Today.path) {
                                todayReselects.tryEmit(Unit)
                            }
                            // Nearby tapped again on its own page: back to the top of the feed, where the header is.
                            if (target == PantopusRoute.Nearby && navController.currentDestination?.route == PantopusRoute.Nearby.path) {
                                nearbyReselects.tryEmit(Unit)
                            }
                            // Profile tapped again on your own page: back to its top (founder, 2026-12-03).
                            if (target == PantopusRoute.Profile && navController.currentDestination?.route == PantopusRoute.Profile.path) {
                                profileReselects.tryEmit(Unit)
                            }
                            // The Mailbox goes back up to its hero when Mail is tapped again on it.
                            if (target == PantopusRoute.Mail && navController.currentDestination?.route == PantopusRoute.Mail.path) {
                                MailboxRepository.announceMailboxTop(incoming = false)
                            }
                            navController.popToTabRoot(target)
                            return@PantopusBottomBar
                        }
                        navController.navigate(target.path) {
                            popUpTo(navController.graph.findStartDestination().id) { saveState = true }
                            launchSingleTop = true
                            restoreState = true
                        }
                    },
                )
            },
        ) { padding: PaddingValues ->
            NavHost(
                navController = navController,
                startDestination = PantopusRoute.Place.path,
                modifier = Modifier.padding(padding).nestedScroll(tabBarScrollConnection),
            ) {
                composable(
                    PantopusRoute.Place.path,
                    // Today opening over Place at launch: no fade from a screen that was never shown.
                    exitTransition = { if (todayOpening) ExitTransition.None else null },
                ) {
                    if (todayOpening) {
                        // The app opened on Today and the person hasn't come to Place yet.
                        if (!todayReached || navController.currentDestination?.route != PantopusRoute.Place.path) {
                            Box(Modifier.fillMaxSize())
                            return@composable
                        }
                        SideEffect { todayOpening = false }
                    }
                    PlaceTabRoot(
                        navController = navController,
                        scrollToTop = placeReselects,
                        ballotHomeId = ballotHomeId,
                        onBallotOpened = { ballotHomeId = null },
                        onOpenMenu = openMenu,
                        onOpenTodayRadon = openTodayRadon,
                        onSetPickupDay = openPickupEditor,
                        verifyHomeId = verifyHomeId,
                        onVerifyOpened = { verifyHomeId = null },
                    )
                }
                // ── The bar (founder decision 2026-11-13: Mail is third): Place · Today · Mail · Pulse · Moments · Plans
                // (Place · Today · Mail · Nearby · Moments · Plans with the Pulse redesign off) ──
                composable(
                    PantopusRoute.Today.path,
                    enterTransition = {
                        if (todayOpening && initialState.destination.route == PantopusRoute.Place.path) EnterTransition.None else null
                    },
                ) {
                    // Today is the first tab for a person with a Home: Back on it leaves the app, as Back on Place does
                    // for everyone else, instead of stepping to Place underneath.
                    val activity = androidx.compose.ui.platform.LocalContext.current.findActivity()
                    androidx.activity.compose.BackHandler(enabled = todayFirst && topRoute == PantopusRoute.Today.path) {
                        activity?.moveTaskToBack(true)
                    }

                    // Today's plan cards open in the Plans tab, as on iOS: the tab comes back on its map with [routes] on
                    // top, so Back lands on the map. Other Plans pages left open there give way; a plan being composed
                    // stays under them, so its draft isn't lost.
                    fun openInPlansTab(vararg routes: String) {
                        navController.navigateToRootTab(PantopusRoute.Plans)
                        if (!navController.isOnBackStack(PlansRoutes.HOST)) navController.popToTabRoot(PantopusRoute.Plans)
                        routes.forEach { navController.navigate(it) }
                    }

                    fun planChat(
                        roomId: String,
                        title: String,
                    ) = ChildRoutes.chatConversationRoom(roomId, title, title.trim().take(1).uppercase(), verified = false)
                    TodayTabScreen(
                        onClaim = { navController.navigate(ChildRoutes.ADD_HOME) },
                        onCheckClaim = { homeId -> navController.navigate(ChildRoutes.waitingRoom(homeId)) },
                        // An agenda task row opens the task's own page.
                        onOpenTask = { homeId, taskId -> navController.navigate(ChildRoutes.householdTaskDetail(homeId, taskId)) },
                        // An Around you post opens its page (reply threads) over Today.
                        onOpenPost = { postId -> navController.navigate(ChildRoutes.pulsePost(postId)) },
                        // "Reply" on an Around you card: the same page with the reply box ready to type in.
                        onReplyPost = { postId -> navController.navigate(ChildRoutes.pulsePostReply(postId)) },
                        // "Repost with your words" on an Around you post: the Pulse composer with the headline quoted.
                        onQuotePost = { postId -> navController.navigate(ChildRoutes.quotePost(postId)) },
                        // A magazine story on a phone: the Story Reader, pushed over Today.
                        onOpenStory = { storyId -> navController.navigate(ChildRoutes.aroundStory(storyId)) },
                        // Tablets and unfolded foldables: the live reader beside the magazine.
                        storyPane = { storyId, onOpen, onMuted, paneModifier ->
                            StoryReaderPane(
                                storyKey = storyId,
                                onOpenStory = onOpen,
                                onQuotePost = { postId -> navController.navigate(ChildRoutes.quotePost(postId)) },
                                onMutedTopic = onMuted,
                                modifier = paneModifier,
                            )
                        },
                        scrollToTop = todayReselects,
                        radonHomeId = radonHomeId,
                        onRadonShown = { radonHomeId = null },
                        pickupHomeId = todayPickupHomeId,
                        onPickupShown = { todayPickupHomeId = null },
                        // The house on Today's flag and "You have mail" row: the Mail tab, as tapping it does.
                        onOpenMail = { navController.navigateToRootTab(PantopusRoute.Mail) },
                        onAsk = { context -> navController.navigate(ChildRoutes.askPantopus(context)) },
                        onAskWhatYouNeed = { homeId -> navController.navigate(ChildRoutes.dispatchAsk(homeId)) },
                        // Nav simplification (spec 2.1): Ask Pantopus · Order & Book · Pay · Post, and Needs you's live rows.
                        quick =
                            TodayQuickActions(
                                onOrderBook = openShop,
                                onPay = { navController.navigate(ChildRoutes.WALLET) },
                                onPost = { createOpen = true },
                                liveRows = liveRows,
                                liveRowsKnown = liveRowsKnown,
                            ),
                        simpler = takenCare.today,
                        onOpenMenu = openMenu,
                        skyShare = skyShare,
                        // The Christmas countdown's button: the card flow on the Mail tab.
                        onSendChristmasCard = openChristmasCards.takeIf { LaunchFeatures.holidayCards && LaunchFeatures.mailbox },
                        // "Type my address" / "Add your address" (TABCARD §4a): the Place tab at its root, the address-first
                        // screen for someone with no address yet (not the Add Home steps).
                        onTypeAddress = { navController.openTabRoot(PantopusRoute.Place) },
                        onOpenPlace = { homeId ->
                            placeLinkScope.launch {
                                currentPlaceHost?.let {
                                    ballotHomeId = homeId
                                    navController.openPlaceLink(it, homeId, null)
                                }
                            }
                        },
                        crewDays =
                            TodayCrewDaysActions(
                                onOpenVisit = { id -> navController.navigate(CrewDayRoutes.visit(id)) },
                                onOpenInvitation = { code -> navController.navigate(CrewDayRoutes.invitation(code)) },
                            ),
                        plans =
                            PlansTodayActions(
                                onOpenPlan = { id -> openInPlansTab(PlansRoutes.plan(id)) },
                                // "Message guests": the plan's chat over the plan, so Back goes to the plan, then the map.
                                onOpenChat = { roomId, title, planId ->
                                    openInPlansTab(PlansRoutes.plan(planId), planChat(roomId, title))
                                },
                                // "Host again" opens over whatever the Plans tab shows, as iOS's composer does.
                                onHostAgain = { kind, planId ->
                                    navController.navigateToRootTab(PantopusRoute.Plans)
                                    navController.navigate(PlansRoutes.host(kind = kind, again = planId))
                                },
                            ),
                    )
                }

                composable(PantopusRoute.Moments.path) {
                    // Moments (the map of what people are posting where they are) is a tab only while the `moments` flag
                    // is on. With it off there is nothing to show here: the switch watch above moves a person to Pulse.
                    if (momentsOn) {
                        GuidanceSpot(GuidanceSpotFacts(GuidanceScreen.Moments))
                        MomentsMapScreen(
                            actions =
                                MomentsMapActions(
                                    onWatch = { navController.navigate(MomentsRoutes.WATCH) },
                                    onAdd = { navController.navigate(MomentsRoutes.compose()) },
                                    onOpenMenu = openMenu,
                                    onMapMoving = { momentsMapMoving = it },
                                ),
                            // The map runs on under the bar, so it keeps its size while the bar slides away and back.
                            barInset = padding.calculateBottomPadding(),
                        )
                    }
                }
                momentsRoutes(
                    nav = navController,
                    external =
                        MomentsExternalRoutes(
                            openMap = {
                                navController.navigateToRootTab(if (pulseReinvented) PantopusRoute.momentsOffTab else PantopusRoute.Moments)
                            },
                            openProfile = { userId, business ->
                                val page =
                                    if (business) {
                                        ChildRoutes.businessProfile(userId, source = BusinessBeaconSource.BusinessMoment.key)
                                    } else {
                                        ChildRoutes.publicProfile(userId)
                                    }
                                navController.navigate(page)
                            },
                            businessActions = businessActions,
                        ),
                )

                composable(PantopusRoute.Plans.path) {
                    // Plans (the map and list of what's on) is a tab only while the `plans` flag is on, with the Pulse
                    // redesign on or off (founder, 2026-10-17). With it off there is nothing to show here: the switch
                    // watch above moves a person standing here to Pulse (Nearby with the redesign off).
                    if (plansFlags.plans) {
                        GuidanceSpot(GuidanceSpotFacts(GuidanceScreen.Plans))
                        PlansMapScreen(
                            actions =
                                PlansMapActions(
                                    onOpenPlan = { id -> navController.navigate(PlansRoutes.plan(id)) },
                                    onAsk = { id -> navController.navigate(PlansRoutes.plan(id, ask = true)) },
                                    onHost = { kind, game ->
                                        navController.navigate(PlansRoutes.host(kind = kind?.wire, game = game?.id))
                                    },
                                    // "Plan with people you know" (Plans step 1): starts on "Only people I invite".
                                    onHostPrivate = { navController.navigate(PlansRoutes.host(startPrivate = true)) },
                                    // "Change" on a repeating plan's card under Your plans (Plans step 2).
                                    onChangePlan = { id -> navController.navigate(PlansRoutes.change(id)) },
                                    // The list's "More nearby" rows: only with the Pulse redesign on (Nearby has them).
                                    onOpenPulse = { navController.navigateToRootTab(PantopusRoute.Pulse) },
                                    onOpenConnections = { navController.navigate(ChildRoutes.CONNECTIONS) },
                                    onInvite = { inviteShare.share(appContext, PLANS_INVITE_MESSAGE, "Invite a friend") },
                                    onAskPantopus = { context -> navController.navigate(ChildRoutes.askPantopus(context)) },
                                    onOpenMenu = openMenu,
                                ),
                        )
                    }
                }
                composable(
                    PantopusRoute.Nearby.path,
                    enterTransition = {
                        if (todayOpening && initialState.destination.route == PantopusRoute.Place.path) EnterTransition.None else null
                    },
                ) {
                    // Pulse is the first tab for a person with no Home (2026-11-30): Back on it leaves the app, as on Today.
                    val pulseActivity = androidx.compose.ui.platform.LocalContext.current.findActivity()
                    androidx.activity.compose.BackHandler(enabled = pulseFirst && topRoute == PantopusRoute.Nearby.path) {
                        pulseActivity?.moveTaskToBack(true)
                    }
                    // With the Pulse redesign on, Nearby is no longer a tab; its old route (saved state, a stale entry)
                    // opens Pulse. With it off this is the bar's Pulse tab (founder decision 2026-11-07): the October 13
                    // feed under the big List | Map switch and the side menu, with Plans its own tab beside it. The
                    // density window is "Verified homes nearby" on Place, and Connections is in the side menu.
                    if (LaunchFeatures.pulseRedesign) {
                        LaunchedEffect(Unit) { navController.navigateToRootTab(PantopusRoute.Pulse) }
                    } else if (pulseReinvented) {
                        // "Pulse, reinvented" (phase 1), only while its switch is on: the one Pulse tab, beside today's feed.
                        ReinventedPulseScreen(
                            actions =
                                ReinventedPulseActions(
                                    onOpenMenu = openMenu,
                                    onOpenPost = { postId -> navController.navigate(ChildRoutes.pulsePost(postId)) },
                                    onWatch = { navController.navigate(MomentsRoutes.WATCH) { launchSingleTop = true } },
                                    onCompose = { navController.navigate(MomentsRoutes.compose()) },
                                    onMakeMoment = { navController.navigate(MomentsRoutes.composeFromPulse()) },
                                    onWritePost = { navController.navigate(ChildRoutes.composePostFromPulse()) },
                                    onSetHome = { navController.navigate(ChildRoutes.ADD_HOME) },
                                    covered = { !navDrawerState.isClosed },
                                    onOpenPlan = { planId -> navController.navigate(PlansRoutes.plan(planId)) },
                                    onQuotePost = { postId -> navController.navigate(ChildRoutes.quotePost(postId)) },
                                    onOpenAuthor = { link -> navController.navigate(ChildRoutes.pulseAuthor(link)) },
                                    // The + chooser's added rows (BRIEF section 9, N3): its Moment and Post stay as they are.
                                    createMore =
                                        app.pantopus.android.ui.screens.feed.reinvented.ReinventedCreateMore(
                                            onStartPlan = startPlan.takeIf { plansFlags.plans },
                                            onSendCard = sendCard.takeIf { cardsForAnyDay },
                                            onPostTask = postTask,
                                            onFindHelp = findHelp,
                                            findHelpMatches = dispatchOnForCreate,
                                            ownerBusiness = chipBusiness?.title,
                                            onSwitchToBusiness = chipBusiness?.let { business -> { openBusiness(business) } },
                                        ),
                                    // PHASE-6 O: what leaves a post's or a Moment's floating window goes where today's pages send it.
                                    postLinks =
                                        ReinventedPostLinks(
                                            onOpenProfile = { userId -> navController.navigate(ChildRoutes.publicProfile(userId)) },
                                            onEdit = { postId -> navController.navigate(ChildRoutes.editPost(postId)) },
                                            onOpenBusiness = { business -> navController.navigate(ChildRoutes.businessProfile(business)) },
                                            onAsk = { context -> navController.navigate(ChildRoutes.askPantopus(context)) },
                                            plansOn = plansFlags.plans,
                                            onOpenSavedPosts = { navController.navigate(ChildRoutes.saved("posts")) },
                                            onOpenMomentAuthor = { userId, business ->
                                                val page = ChildRoutes.publicProfile(userId)
                                                val moment = BusinessBeaconSource.BusinessMoment.key
                                                navController.navigate(
                                                    if (business) ChildRoutes.businessProfile(userId, source = moment) else page,
                                                )
                                            },
                                            businessActions = businessActions,
                                        ),
                                ),
                            scrollToTop = nearbyReselects,
                        )
                    } else {
                        FeedScreen(
                            onOpenMenu = openMenu,
                            scrollToTop = nearbyReselects,
                            onOpenPost = { postId -> navController.navigate(ChildRoutes.pulsePost(postId)) },
                            onOpenAuthor = { link -> navController.navigate(ChildRoutes.pulseAuthor(link)) },
                            onCompose = { intent -> navController.navigate(ChildRoutes.composePost(intent.key)) },
                            onComposeStarter = { starter ->
                                navController.navigate(
                                    ChildRoutes.composePost(PulseIntent.Ask.key, starter.placeholder),
                                )
                            },
                            onAsk = { context -> navController.navigate(ChildRoutes.askPantopus(context)) },
                            onOpenSavedPosts = { navController.navigate(ChildRoutes.saved("posts")) },
                            onQuotePost = { postId -> navController.navigate(ChildRoutes.quotePost(postId)) },
                        )
                    }
                }
                crewDayRoutes(navController, crewDayExternalRoutes(navController))
                plansRoutes(
                    nav = navController,
                    external =
                        PlansExternalRoutes(
                            // With the Pulse redesign off, the October 13 feed over the Plans pages.
                            openPulse = {
                                if (LaunchFeatures.pulseRedesign) {
                                    navController.navigateToRootTab(PantopusRoute.Pulse)
                                } else {
                                    navController.navigate(ChildRoutes.PULSE_FEED)
                                }
                            },
                            openConnections = { navController.navigate(ChildRoutes.CONNECTIONS) },
                            openTable = navController::openTable,
                            openChat = { roomId, title, _ ->
                                navController.navigate(
                                    ChildRoutes.chatConversationRoom(
                                        roomId = roomId,
                                        displayName = title,
                                        initials = title.trim().take(1).uppercase(),
                                        verified = false,
                                    ),
                                )
                            },
                            openVerification = { target ->
                                navController.navigate(
                                    when (target) {
                                        HubVerificationTarget.AddHome -> ChildRoutes.ADD_HOME
                                        is HubVerificationTarget.WaitingRoom -> ChildRoutes.waitingRoom(target.homeId)
                                        is HubVerificationTarget.Residency -> ChildRoutes.homeResidency(target.homeId)
                                        is HubVerificationTarget.ClaimOwnership -> ChildRoutes.claimOwnership(target.homeId)
                                    },
                                )
                            },
                            openNearby = { navController.navigateToRootTab(PantopusRoute.Plans) },
                            askPantopus = { context -> navController.navigate(ChildRoutes.askPantopus(context)) },
                            openProfile = { userId -> navController.navigate(ChildRoutes.publicProfile(userId)) },
                            openBusiness = { businessId -> navController.navigate(ChildRoutes.businessProfile(businessId)) },
                            openMessage = { userId, name ->
                                navController.navigate(
                                    ChildRoutes.chatConversationFromPicker(
                                        userId = userId,
                                        displayName = name,
                                        initials = name.trim().take(1).uppercase(),
                                        verified = false,
                                        locality = null,
                                    ),
                                )
                            },
                        ),
                )
                composable(PantopusRoute.Mail.path) {
                    // Mailbox is off for launch (contract §9): this tab is Messages, the conversation list itself.
                    if (!LaunchFeatures.mailbox) {
                        // Opened by the chat button: Back returns to the tab it was opened from.
                        androidx.activity.compose.BackHandler(onBack = closeMessages)
                        GuidanceSpot(GuidanceSpotFacts(GuidanceScreen.Messages))
                        return@composable InboxScreen(
                            onOpenConversation = { row -> navController.navigate(ChildRoutes.chatConversation(row)) },
                            onCompose = { navController.navigate(ChildRoutes.NEW_MESSAGE) },
                            onOpenSearch = { navController.navigate(ChildRoutes.CHAT_SEARCH) },
                            onBack = closeMessages,
                            backLabel = messagesReturnTab.label,
                        )
                    }
                    // The Mail tab (2026-10-27): the Mailbox is its top screen, with the side menu; Messages is its
                    // own tab beside it.
                    // Everything on the tab asks who's holding the phone first (founder, 2026-11-06): on a cancel the
                    // tab stays on its cover, and the bar still goes elsewhere.
                    SensitiveScreenGuard(reason = MAIL_GUARD_REASON, onRejected = {}) {
                        MailboxRootScreen(
                            onOpenMail = { mailId ->
                                navController.navigate(ChildRoutes.mailboxItemDetail(mailId))
                            },
                            onOpenCard = { mailId, next ->
                                navController.navigate(ChildRoutes.mailboxItemDetail(mailId, next))
                            },
                            onOpenSearch = { navController.navigate(ChildRoutes.MAILBOX_SEARCH) },
                            onOpenVacationHold = { navController.navigate(ChildRoutes.MAILBOX_VACATION) },
                            onOpenStamps = { navController.navigate(ChildRoutes.STAMPS) },
                            onOpenCompose = { navController.navigate(ChildRoutes.CEREMONIAL_MAIL) },
                            onOpenRoutingQueue = { navController.navigate(ChildRoutes.MAIL_ROUTING_QUEUE) },
                            onOpenMailParty = { navController.navigate(ChildRoutes.MAILBOX_PARTY) },
                            onOpenCommunity = { navController.navigate(ChildRoutes.MAILBOX_COMMUNITY) },
                            onOpenRecords = { navController.navigate(ChildRoutes.MAILBOX_HOME_RECORDS) },
                            onOpenMailTasks = { navController.navigate(ChildRoutes.mailTaskList()) },
                            onBack = null,
                            onOpenMenu = openMenu,
                            // The Counter's Pay opens the existing invoice screen; the closed Home drawer's Verify your home
                            // opens the Place verify sheet's doors for that Home, as the letter page does.
                            onPay = { invoiceId -> navController.navigate(ChildRoutes.invoiceDetail(invoiceId)) },
                            onStartVerify = { homeId, method -> navController.openPlaceVerify(method, homeId) },
                            onOpenVerificationStatus = { homeId -> navController.navigate(ChildRoutes.waitingRoom(homeId)) },
                            onOpenCards = { navController.navigate(ChildRoutes.mailboxCards(null)) },
                            onOpenCardKind = { kind ->
                                navController.navigate(kind?.let { ChildRoutes.card(it) } ?: ChildRoutes.CARD_SHEET)
                            },
                            onOpenSentCard = { id -> navController.navigate(ChildRoutes.mailboxSentCard(id)) },
                            onOpenOffer = { deliveryId, homeId -> navController.navigate(MailOffersRoutes.offer(deliveryId, homeId)) },
                            onOpenSavings = { navController.navigate(MailOffersRoutes.SAVINGS) },
                            onOpenWallet = { navController.navigate(ChildRoutes.WALLET) },
                        )
                    }
                }
                // Wave E: a Local Offer from the Home drawer's shelf (nothing leads here while its switch is off).
                mailComposable(
                    navController = navController,
                    route = MailOffersRoutes.OFFER,
                    arguments = MailOffersRoutes.offerArguments,
                ) {
                    LocalOfferScreen(
                        routes =
                            LocalOfferRoutes(
                                onBack = { navController.popBackStack() },
                                onOpenInvoice = { invoiceId, redemptionId, deliveryId ->
                                    navController.navigate(ChildRoutes.invoiceDetailWithCoupon(invoiceId, redemptionId, deliveryId))
                                },
                                onOpenBusiness = { businessId, fromNote ->
                                    val from = if (fromNote) BusinessBeaconSource.MailNote else BusinessBeaconSource.MailOffer
                                    navController.navigate(ChildRoutes.businessProfile(businessId, source = from.key))
                                },
                                onOpenVaultMail = { mailId -> navController.navigate(ChildRoutes.mailboxItemDetail(mailId)) },
                                onOpenBooking = { page, service -> navController.navigate(SchedulingRoutes.publicBooking(page, service)) },
                                onOpenPayment = { url -> navController.openPayment(url) },
                                onOpenStorefront = { businessId, itemId, deliveryId ->
                                    navController.navigate(
                                        ChildRoutes.businessProfile(
                                            businessId,
                                            source = BusinessBeaconSource.MailCoupon.key,
                                            opening = StorefrontOpening(itemId = itemId, bag = true, offerDeliveryId = deliveryId),
                                        ),
                                    )
                                },
                            ),
                    )
                }
                // What the person saved with them, from the line under the shelf.
                mailComposable(navController = navController, route = MailOffersRoutes.SAVINGS) {
                    SavingsScreen(
                        onBack = { navController.popBackStack() },
                        onOpenOffer = { deliveryId -> navController.navigate(MailOffersRoutes.offer(deliveryId, null)) },
                        onOpenBusiness = { username -> navController.navigate(ChildRoutes.businessProfile(username)) },
                    )
                }
                composable(
                    PantopusRoute.Pulse.path,
                    enterTransition = {
                        if (todayOpening && initialState.destination.route == PantopusRoute.Place.path) EnterTransition.None else null
                    },
                ) {
                    // Pulse is the first tab for a person with no Home (2026-11-30): Back on it leaves the app, as on Today.
                    val pulseActivity = androidx.compose.ui.platform.LocalContext.current.findActivity()
                    androidx.activity.compose.BackHandler(enabled = pulseFirst && topRoute == PantopusRoute.Pulse.path) {
                        pulseActivity?.moveTaskToBack(true)
                    }
                    // Nearby's other content lives here now: the neighborhood meter or "Set up a home" as one
                    // quiet-state card, and Connections (Beacons too, while that launch cut is off) in the top menu.
                    // With the Pulse redesign off the October 13 feed is the bar's Pulse tab on the `root/nearby` route
                    // (founder decision 2026-11-07): this route (saved state, a stale entry) opens it there.
                    if (!LaunchFeatures.pulseRedesign) {
                        LaunchedEffect(Unit) { openPulseTab() }
                        return@composable
                    }
                    val quietMeter: NearbyViewModel = hiltViewModel()
                    val quietStateCard =
                        pulseQuietStateCard(
                            onClaim = { navController.navigate(ChildRoutes.ADD_HOME) },
                            viewModel = quietMeter,
                        )
                    FeedScreen(
                        onOpenPost = { postId -> navController.navigate(ChildRoutes.pulsePost(postId)) },
                        onOpenAuthor = { link -> navController.navigate(ChildRoutes.pulseAuthor(link)) },
                        onCompose = { intent -> navController.navigate(ChildRoutes.composePost(intent.key)) },
                        onComposeStarter = { starter ->
                            navController.navigate(
                                ChildRoutes.composePost(PulseIntent.Ask.key, starter.placeholder),
                            )
                        },
                        topMenu =
                            FeedTopMenu(
                                onOpenConnections = { navController.navigate(ChildRoutes.CONNECTIONS) },
                                // Launch cut #1 (Beacon): no Beacons entry for the first launch.
                                onOpenBeacons = { navController.navigate(ChildRoutes.BEACONS_FEED) }.takeIf { LaunchFeatures.beacon },
                            ),
                        quietStateCard = quietStateCard,
                        onRefreshQuietStateCard = quietMeter::refresh,
                        onOpenSavedPosts = { navController.navigate(ChildRoutes.saved("posts")) },
                        onQuotePost = { postId -> navController.navigate(ChildRoutes.quotePost(postId)) },
                    )
                }
                composable(PantopusRoute.Tasks.path) { entry ->
                    // Launch cut #4 (Open Gigs): hidden for the first launch.
                    if (!LaunchFeatures.openGigs) return@composable LaunchCutPlaceholder("Open tasks", navController)
                    GigsFeedScreen(
                        onOpenGig = { gigId -> navController.navigate(ChildRoutes.gigDetail(gigId)) },
                        onCompose = { category -> navController.navigate(ChildRoutes.composeGig(category.key)) },
                        onOpenMap = { category -> navController.navigate(ChildRoutes.tasksMap(category.key)) },
                        onOpenSearch = { navController.navigate(ChildRoutes.GIG_SEARCH) },
                        onOpenSupportTrain = { trainId ->
                            navController.navigate(ChildRoutes.supportTrainDetail(trainId))
                        },
                        onOpenMyTasks = { navController.navigate(ChildRoutes.MY_TASKS) },
                        onOpenMySupportTrains = { navController.navigate(ChildRoutes.SUPPORT_TRAINS) },
                        onFindWork = rememberFindWorkOpener(navController),
                        onOpenDraft = rememberDraftOpener { id -> navController.openOnce(ChildRoutes.composeGigDraft(id)) },
                        onEditGig = { gigId -> navController.navigate(ChildRoutes.editGig(gigId)) },
                        alerts = rememberTaskAlertsLink(navController, entry),
                    )
                }
                composable(PantopusRoute.Marketplace.path) {
                    // Launch cut #3 (Marketplace): hidden for the first launch.
                    if (!LaunchFeatures.marketplace) return@composable LaunchCutPlaceholder("Marketplace", navController)
                    MarketplaceScreen(
                        onOpenListing = { listingId -> navController.navigate(ChildRoutes.listingDetail(listingId)) },
                        onCompose = { navController.navigate(ChildRoutes.COMPOSE_LISTING) },
                        onFindItem = rememberFindItemOpener(navController),
                        onSelling = rememberSellingOpener(navController),
                    )
                }
                composable(PantopusRoute.Messages.path) {
                    // Messages while Mailbox is on: the conversation list, opened by the chat button (founder decision
                    // 2026-11-08). Back returns to the tab it was opened from.
                    androidx.activity.compose.BackHandler(onBack = closeMessages)
                    // The conversation list, for the guidance cards: card 21 (the first connection).
                    GuidanceSpot(GuidanceSpotFacts(GuidanceScreen.Messages))
                    InboxScreen(
                        onOpenConversation = { row ->
                            navController.navigate(ChildRoutes.chatConversation(row))
                        },
                        onCompose = { navController.navigate(ChildRoutes.NEW_MESSAGE) },
                        onOpenSearch = { navController.navigate(ChildRoutes.CHAT_SEARCH) },
                        onBack = closeMessages,
                        backLabel = messagesReturnTab.label,
                    )
                }
                // Profile (founder decision 2026-12-03): your own profile as the bar's last tab, with ☰.
                composable(PantopusRoute.Profile.path) {
                    OwnProfile(navController = navController, onOpenMenu = openMenu, scrollToTop = profileReselects)
                }
                composable(
                    ChildRoutes.PROFILE,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.PROFILE_TAB_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                        ),
                ) { profileEntry ->
                    OwnProfile(
                        navController = navController,
                        expandMonthlyReceipt =
                            profileEntry.arguments
                                ?.getString(ChildRoutes.PROFILE_TAB_KEY)
                                ?.lowercase() == "receipt",
                        // The cover's ✕.
                        onClose = { navController.popBackStack() },
                    )
                }

                composable(ChildRoutes.MY_HOMES) {
                    MyHomesListScreen(
                        onOpenHome = { homeId -> navController.navigate(ChildRoutes.homeDashboard(homeId)) },
                        onOpenTasks = { homeId -> navController.navigate(ChildRoutes.homeTasks(homeId)) },
                        onAddHome = { navController.navigate(ChildRoutes.ADD_HOME) },
                        onFindHome = { navController.navigate(ChildRoutes.FIND_HOME) },
                        onBack = { navController.popBackStack() },
                        onUploadOwnershipEvidence = { homeId ->
                            navController.navigate(ChildRoutes.claimOwnership(homeId))
                        },
                        onVerifyResidency = { homeId ->
                            navController.navigate(ChildRoutes.homeResidency(homeId))
                        },
                        onSendResidencyDocument = { homeId -> navController.navigate(ChildRoutes.verifyResidency(homeId)) },
                        onOpenWaitingRoom = { homeId -> navController.navigate(ChildRoutes.waitingRoom(homeId)) },
                    )
                }
                composable(ChildRoutes.MY_LISTINGS) {
                    // Launch cut #3 (Marketplace): hidden for the first launch.
                    if (!LaunchFeatures.marketplace) return@composable LaunchCutPlaceholder("My listings", navController)
                    MyListingsScreen(
                        onOpenListing = { listingId -> navController.navigate(ChildRoutes.listingDetail(listingId)) },
                        onCompose = { navController.navigate(ChildRoutes.COMPOSE_LISTING) },
                        onBack = { navController.popBackStack() },
                        onSelling = rememberSellingOpener(navController),
                    )
                }
                composable(ChildRoutes.MY_BUSINESSES) {
                    MyBusinessesScreen(
                        // One front page for a business: Business Mode, as from the menu (its older page only where the mode
                        // can't open it).
                        onOpenBusiness = { businessId ->
                            businessScope.launch {
                                if (!bizLinks.openHome(businessId)) navController.navigate(ChildRoutes.businessOwner(businessId))
                            }
                        },
                        onRegister = { navController.navigate(ChildRoutes.CREATE_BUSINESS) },
                        onClaim = {
                            navController.navigate(if (businessMapOn) ChildRoutes.BUSINESS_MAP else ChildRoutes.DISCOVER_BUSINESSES)
                        },
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(ChildRoutes.CREATE_BUSINESS) {
                    CreateBusinessWizardScreen(
                        onDismiss = { navController.popBackStack() },
                        // A new business starts in Business Mode, where its orders, catalog and money are.
                        onOpenBusiness = { businessId ->
                            businessScope.launch {
                                val mode = bizLinks.find(businessId)
                                navController.popBackStack(ChildRoutes.CREATE_BUSINESS, inclusive = true)
                                if (!bizLinks.openHome(mode)) navController.navigate(ChildRoutes.businessOwner(businessId))
                            }
                        },
                        // The claim flow's "A document": the existing upload, over the new draft's dashboard.
                        onUploadDocument = { businessId ->
                            navController.popBackStack(ChildRoutes.CREATE_BUSINESS, inclusive = true)
                            navController.navigate(ChildRoutes.businessOwner(businessId))
                            navController.navigate(ChildRoutes.businessLegal(businessId))
                        },
                    )
                }
                composable(
                    route = ChildRoutes.CREATE_BUSINESS_CLAIM,
                    arguments =
                        listOf(
                            navArgument(BusinessClaimViewModel.CLAIM_CANDIDATE_KEY) { type = NavType.StringType },
                            navArgument(BusinessClaimViewModel.CLAIM_NAME_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                        ),
                ) {
                    CreateBusinessWizardScreen(
                        onDismiss = { navController.popBackStack() },
                        onOpenBusiness = { businessId ->
                            businessScope.launch {
                                val mode = bizLinks.find(businessId)
                                navController.popBackStack(ChildRoutes.CREATE_BUSINESS_CLAIM, inclusive = true)
                                if (!bizLinks.openHome(mode)) navController.navigate(ChildRoutes.businessOwner(businessId))
                            }
                        },
                        onUploadDocument = { businessId ->
                            navController.popBackStack(ChildRoutes.CREATE_BUSINESS_CLAIM, inclusive = true)
                            navController.navigate(ChildRoutes.businessOwner(businessId))
                            navController.navigate(ChildRoutes.businessLegal(businessId))
                        },
                    )
                }
                composable(
                    route = ChildRoutes.BUSINESS_MAP_ROUTE,
                    arguments =
                        BusinessMapOpening.ARGUMENTS.map { key ->
                            navArgument(key) {
                                type = NavType.StringType
                                nullable = true
                            }
                        },
                ) { entry ->
                    // The business map's server switch (CONTRACT 2): off, the route is today's placeholder.
                    if (!businessMapOn) return@composable LaunchCutPlaceholder("Business map", navController)
                    // Back to the screen it was opened from, as it was left; the side menu only with nothing under the map.
                    val back: () -> Unit = { navController.popBackStack() }
                    val hasScreenUnder = remember(entry) { navController.previousBackStackEntry != null }
                    BusinessMapScreen(
                        onOpenMenu = openMenu,
                        onBack = back.takeIf { hasScreenUnder },
                        onOpenBusiness = { businessId ->
                            navController.navigate(ChildRoutes.businessProfile(businessId, source = BusinessBeaconSource.BusinessMap.key))
                        },
                        onOpenItem = { businessId, itemId ->
                            navController.navigate(
                                ChildRoutes.businessProfile(
                                    businessId,
                                    source = BusinessBeaconSource.BusinessMap.key,
                                    opening = StorefrontOpening(itemId = itemId, bag = itemId == null),
                                ),
                            )
                        },
                        onOpenChat = businessActions.openChat,
                        onClaim = { candidateId, name -> navController.navigate(ChildRoutes.createBusinessClaim(candidateId, name)) },
                        // Wave C from a card, as the business page does it.
                        customer =
                            BusinessMapCustomerRoutes(
                                openQuoteChat = { chat -> navController.navigate(ChildRoutes.businessChat(chat)) },
                                bookService = {
                                    navController.navigate(
                                        SchedulingRoutes.publicBooking(it.pageSlug, service = it.eventTypeSlug),
                                    )
                                },
                                bookTimes = { pageSlug -> navController.navigate(SchedulingRoutes.publicBooking(pageSlug)) },
                            ),
                    )
                }
                composable(
                    route = ChildRoutes.BUSINESS_CLAIM,
                    arguments = listOf(navArgument(BusinessClaimViewModel.EXISTING_BUSINESS_KEY) { type = NavType.StringType }),
                ) {
                    BusinessClaimScreen(
                        onClose = { navController.popBackStack() },
                        onOpenBusiness = { navController.popBackStack() },
                        onUploadDocument = { businessId ->
                            navController.popBackStack()
                            navController.navigate(ChildRoutes.businessLegal(businessId))
                        },
                    )
                }
                composable(
                    route = ChildRoutes.BUSINESS_FILE,
                    arguments = listOf(navArgument(ChildRoutes.BUSINESS_OWNER_ID_KEY) { type = NavType.StringType }),
                ) {
                    BusinessFileScreen(onBack = { navController.popBackStack() })
                }
                composable(
                    route = ChildRoutes.PLACE_DASHBOARD,
                    arguments = listOf(navArgument(PLACE_DASHBOARD_HOME_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    val homeId = entry.arguments?.getString(PLACE_DASHBOARD_HOME_ID_KEY).orEmpty()
                    // Your Place for a Home the Place tab can't open (a link to it), on top of the stack. Choosing a
                    // Home in its sheet makes that Home the tab's root; a Home that turns unreadable here (left,
                    // removed, deleted) sends the tab back to its root, which moves on as a relaunch would.
                    PlaceDashboardDestination(
                        navController = navController,
                        homeId = homeId,
                        scrollToBallot = ballotHomeId == homeId,
                        onBallotOpened = { ballotHomeId = null },
                        onOpenTodayRadon = { openTodayRadon(homeId) },
                        onSetPickupDay = { openPickupEditor(homeId) },
                        onOpenMenu = openMenu,
                        onSwitchHome = { id ->
                            currentPlaceHost?.switchHome(id)
                            navController.openTabRoot(PantopusRoute.Place)
                        },
                        onPlaceUnavailable = { goneId ->
                            // Only if this unreadable Home is still on screen.
                            if (navController.currentBackStackEntry?.arguments?.getString(PLACE_DASHBOARD_HOME_ID_KEY) == goneId) {
                                currentPlaceHost?.replaceUnavailable(goneId)
                                navController.popBackStack(PantopusRoute.Place.path, inclusive = false)
                            }
                        },
                    )
                }
                composable(
                    route = ChildRoutes.PLACE_PRIVACY_MIRROR,
                    arguments = listOf(navArgument(PRIVACY_MIRROR_HOME_ID_KEY) { type = NavType.StringType }),
                ) {
                    PlacePrivacyMirrorScreen(onBack = { navController.popBackStack() })
                }
                composable(
                    route = ChildRoutes.SAVED_PLACE_DETAIL,
                    arguments =
                        listOf(
                            navArgument(PLACE_DETAIL_SAVED_ID_KEY) { type = NavType.StringType },
                            navArgument(PLACE_DETAIL_SLUG_KEY) { type = NavType.StringType },
                        ),
                ) {
                    PlaceDetailScreen(onBack = { navController.popBackStack() }, skyShare = skyShare)
                }
                composable(
                    route = ChildRoutes.PLACE_DETAIL,
                    arguments =
                        listOf(
                            navArgument(PLACE_DETAIL_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument(PLACE_DETAIL_SLUG_KEY) { type = NavType.StringType },
                        ),
                ) { entry ->
                    val homeId = entry.arguments?.getString(PLACE_DETAIL_HOME_ID_KEY).orEmpty()
                    PlaceDetailScreen(
                        onBack = { navController.popBackStack() },
                        onOpenBallot = {
                            ballotHomeId = homeId
                            navController.popBackStack()
                        },
                        // A locked section's "Verify address" opens the dashboard's verify sheet and its real flows.
                        onStartVerify = { method -> navController.openPlaceVerify(method, homeId) },
                        onOpenVerificationStatus = { navController.navigate(ChildRoutes.waitingRoom(homeId)) },
                        onAsk = { context -> navController.navigate(ChildRoutes.askPantopus(context)) },
                        skyShare = skyShare,
                        pickup =
                            PickupJourney(
                                editorRequested = pickupEditorHomeId == homeId,
                                onEditorOpened = { pickupEditorHomeId = null },
                                onSeeInToday = {
                                    todayPickupHomeId = homeId
                                    navController.navigateToRootTab(PantopusRoute.Today)
                                },
                            ),
                        onOpenTaxAppeal = { navController.navigate(ChildRoutes.taxAppeal(homeId)) },
                    )
                }
                composable(
                    route = ChildRoutes.TAX_APPEAL,
                    arguments =
                        listOf(
                            navArgument(TaxAppealViewModel.HOME_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                        ),
                ) {
                    TaxAppealScreen(
                        onBack = { navController.popBackStack() },
                        routes =
                            TaxAppealRoutes(
                                onAddHome = { navController.navigate(ChildRoutes.ADD_HOME) },
                                onConfirmOwner = { homeId -> navController.navigate(ChildRoutes.claimOwnership(homeId)) },
                                onClaimStatus = { homeId -> navController.navigate(ChildRoutes.waitingRoom(homeId)) },
                                onOpenMoney = { homeId ->
                                    navController.navigate(ChildRoutes.placeDetail(homeId, PlaceDetailGroup.MONEY.slug))
                                },
                                onOpenRecord = { homeId -> navController.navigate(ChildRoutes.homeRecord(homeId)) },
                            ),
                    )
                }
                composable(
                    route = ChildRoutes.PLACE_PULSE,
                    arguments = listOf(navArgument(PLACE_PULSE_HOME_ID_KEY) { type = NavType.StringType }),
                ) {
                    PlacePulseScreen(onBack = { navController.popBackStack() })
                }
                composable(
                    route = ChildRoutes.PLACE_VERIFY_STATUS,
                    arguments =
                        listOf(
                            navArgument(PLACE_VERIFY_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument(PLACE_VERIFY_METHOD_KEY) { type = NavType.StringType },
                            navArgument(PLACE_VERIFY_ADDRESS_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                        ),
                ) { entry ->
                    val verifyHomeId = entry.arguments?.getString(PLACE_VERIFY_HOME_ID_KEY).orEmpty()
                    val verifyAddress = entry.arguments?.getString(PLACE_VERIFY_ADDRESS_KEY).orEmpty()
                    when (val method = PlaceVerifyMethod.fromSlug(entry.arguments?.getString(PLACE_VERIFY_METHOD_KEY))) {
                        // Faster home verification's phone check (FASTVERIFY phase 3).
                        PlaceVerifyMethod.PHONE ->
                            PhoneCheckScreen(
                                onBack = { navController.popBackStack() },
                                onDone = { navController.popBackStack() },
                                onOpenMethod = { other ->
                                    navController.popBackStack()
                                    navController.openPlaceVerify(other, verifyHomeId, verifyAddress)
                                },
                                onMailCode = {
                                    navController.popBackStack()
                                    navController.navigate(ChildRoutes.postcardVerification(verifyHomeId))
                                },
                            )
                        // A bill read at once (FASTVERIFY phase 4): "You're verified".
                        PlaceVerifyMethod.DOCUMENT ->
                            BillVerifiedScreen(
                                onDone = { navController.popBackStack() },
                                onMailCode = {
                                    navController.popBackStack()
                                    navController.navigate(ChildRoutes.postcardVerification(verifyHomeId))
                                },
                            )
                        // The location check (FASTVERIFY phase 5), apps only.
                        PlaceVerifyMethod.LOCATION ->
                            LocationCheckScreen(
                                onBack = { navController.popBackStack() },
                                onDone = { navController.popBackStack() },
                                onOpenMethod = { other ->
                                    navController.popBackStack()
                                    navController.openPlaceVerify(other, verifyHomeId, verifyAddress)
                                },
                                onMailCode = {
                                    navController.popBackStack()
                                    navController.navigate(ChildRoutes.postcardVerification(verifyHomeId))
                                },
                            )
                        // Confirming a home without documents (VERIFY2): Stripe's photo of an ID and a selfie.
                        PlaceVerifyMethod.ID ->
                            IdCheckScreen(
                                onBack = { navController.popBackStack() },
                                onDone = { navController.popBackStack() },
                                onOpenMethod = { other ->
                                    navController.popBackStack()
                                    navController.openPlaceVerify(other, verifyHomeId, verifyAddress)
                                },
                                onMailCode = {
                                    navController.popBackStack()
                                    navController.navigate(ChildRoutes.postcardVerification(verifyHomeId))
                                },
                            )
                        PlaceVerifyMethod.PRIVATE_ADDRESS ->
                            PrivateAddressScreen(
                                homeId = verifyHomeId,
                                onBack = { navController.popBackStack() },
                                onAddDocument = { navController.navigate(ChildRoutes.verifyResidency(verifyHomeId)) },
                            )
                        // These have screens of their own; nothing opens them here.
                        PlaceVerifyMethod.MAIL, PlaceVerifyMethod.LANDLORD, PlaceVerifyMethod.OWNER ->
                            LaunchedEffect(Unit) {
                                navController.popBackStack()
                                navController.openPlaceVerify(method, verifyHomeId)
                            }
                    }
                }
                composable(
                    route = ChildRoutes.NEIGHBOR_COMPOSE,
                    arguments =
                        listOf(
                            navArgument(NEIGHBOR_COMPOSE_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument(NEIGHBOR_COMPOSE_ADDRESS_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                        ),
                ) {
                    NeighborMessageComposeScreen(
                        onBack = { navController.popBackStack() },
                        onDone = { navController.popBackStack() },
                    )
                }
                composable(route = ChildRoutes.NEIGHBOR_INBOX) {
                    NeighborMessageInboxScreen(
                        onBack = { navController.popBackStack() },
                        onOpenMessage = { messageId -> navController.navigate(ChildRoutes.neighborMessage(messageId)) },
                    )
                }
                composable(route = ChildRoutes.VERIFIED_HOMES_NEARBY) {
                    VerifiedHomesNearbyScreen(
                        onBack = { navController.popBackStack() },
                        onClaim = { navController.navigate(ChildRoutes.ADD_HOME) },
                        onOpenMarketplace = { navController.navigate(PantopusRoute.Marketplace.path) },
                        onOpenTasks = { navController.navigate(PantopusRoute.Tasks.path) },
                        onInvite = { inviteShare.share(appContext, NEIGHBORHOOD_INVITE_MESSAGE, "Invite homes near you") },
                    )
                }
                composable(
                    route = ChildRoutes.NEIGHBOR_MESSAGE,
                    arguments = listOf(navArgument(NEIGHBOR_MESSAGE_ID_KEY) { type = NavType.StringType }),
                ) {
                    NeighborMessageReceivedScreen(onBack = { navController.popBackStack() })
                }
                composable(
                    route = ChildRoutes.HOME_RECORD,
                    arguments = listOf(navArgument(HomeRecordViewModel.HOME_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    val homeId = entry.arguments?.getString(HomeRecordViewModel.HOME_ID_KEY).orEmpty()
                    HomeRecordScreen(
                        title = "Your home’s record",
                        onBack = { navController.popBackStack() },
                        onAppLink = { path ->
                            // The record's id-less buttons name this Home's own claim and address verification.
                            when (path.removePrefix("/app")) {
                                "/homes/claim-owner" -> navController.navigate(ChildRoutes.claimOwnership(homeId))
                                "/homes/verify-address" -> navController.navigate(ChildRoutes.verifyResidency(homeId))
                                else -> DeepLinkRouter.handle(path)
                            }
                        },
                    )
                }
                composable(
                    route = ChildRoutes.HOME_DASHBOARD,
                    arguments = listOf(navArgument(HOME_DASHBOARD_HOME_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    val homeId = entry.arguments?.getString(HOME_DASHBOARD_HOME_ID_KEY)
                    val inMenu = homeId != null && (drawerContext as? NavigationDrawerContext.Home)?.id == homeId
                    HomeDashboardScreen(
                        onBack = { navController.popBackStack() },
                        onOpenMenu = openMenu.takeIf { inMenu },
                        onInviteOwner = { homeId ->
                            navController.navigate(ChildRoutes.inviteOwner(homeId, ""))
                        },
                        onClaimOwnership = { homeId ->
                            // The ownership-claim flow branches on whether the
                            // resident is the owner or a renter. Until the
                            // backend wires that decision into the claim
                            // start endpoint, we key off the sample-data
                            // homeId pattern so QA can hit either path. Both
                            // branches start identically from the dashboard
                            // banner.
                            val target =
                                if (
                                    homeId.contains("renter", ignoreCase = true) ||
                                    homeId.contains("verify-landlord", ignoreCase = true)
                                ) {
                                    ChildRoutes.verifyLandlord(homeId)
                                } else {
                                    ChildRoutes.claimOwnership(homeId)
                                }
                            navController.navigate(target)
                        },
                        onOpenClaimsList = { navController.navigate(ChildRoutes.MY_CLAIMS) },
                        onOpenBills = { homeId ->
                            navController.navigate(ChildRoutes.homeBills(homeId))
                        },
                        onOpenPolls = { homeId ->
                            navController.navigate(ChildRoutes.homePolls(homeId))
                        },
                        onOpenPlaceholder = { label ->
                            navController.navigate(ChildRoutes.placeholder(label))
                        },
                        onOpenPets = { homeId ->
                            navController.navigate(ChildRoutes.homePets(homeId))
                        },
                        onOpenCalendar = { homeId ->
                            navController.navigate(ChildRoutes.homeCalendar(homeId))
                        },
                        onOpenDocs = { homeId ->
                            navController.navigate(ChildRoutes.homeDocs(homeId))
                        },
                        onOpenEmergency = { homeId ->
                            navController.navigate(ChildRoutes.homeEmergency(homeId))
                        },
                        onOpenPackages = { homeId ->
                            navController.navigate(ChildRoutes.homePackages(homeId))
                        },
                        onOpenAccessCodes = { homeId, homeName ->
                            navController.navigate(ChildRoutes.accessCodes(homeId, homeName))
                        },
                        onOpenGuestPasses = { homeId -> navController.navigate(ChildRoutes.guestPasses(homeId)) },
                        onOpenTasks = { homeId ->
                            navController.navigate(ChildRoutes.homeTasks(homeId))
                        },
                        onOpenMaintenance = { homeId ->
                            navController.navigate(ChildRoutes.homeMaintenance(homeId))
                        },
                        onOpenIssues = { homeId ->
                            navController.navigate(ChildRoutes.homeIssues(homeId))
                        },
                        onOpenMembers = { homeId ->
                            navController.navigate(ChildRoutes.homeMembers(homeId))
                        },
                        // The owners themselves, with adding one and handing the home over. Discoverability and the claim
                        // rules stay in Home settings, "Ownership & Security".
                        onOpenOwnership = { homeId -> navController.navigate(ChildRoutes.homeOwners(homeId)) },
                        onOpenRecord = { homeId -> navController.navigate(ChildRoutes.homeRecord(homeId)) },
                        onOpenResidencyStatus = { homeId -> navController.navigate(ChildRoutes.homeResidency(homeId)) },
                        // A recorded sale's notification opens this page (VERIFY2).
                        saleQuestion = { homeId, address ->
                            HomeSaleQuestion(
                                homeId = homeId,
                                address = address,
                                onStartVerify = { method -> navController.openPlaceVerify(method, homeId, address) },
                                onOpenVerificationStatus = { navController.navigate(ChildRoutes.waitingRoom(homeId)) },
                                onLeaveHome = { navController.navigate(ChildRoutes.leaveHome(homeId)) },
                                modifier = Modifier.padding(horizontal = Spacing.s4),
                            )
                        },
                        onOpenPropertyDetails = { homeId ->
                            navController.navigate(ChildRoutes.propertyDetails(homeId))
                        },
                        onOpenSettings = { homeId ->
                            navController.navigate(ChildRoutes.homeSettings(homeId))
                        },
                        onHireHelp = { categoryKey, link ->
                            // H1 — "Hire" on a seasonal-checklist item opens
                            // the gig composer pre-filtered to the item's
                            // category and links the posted task to the item.
                            navController.navigate(ChildRoutes.composeChecklistHire(categoryKey, link))
                        },
                        onAddTask = { homeId ->
                            navController.navigate(ChildRoutes.addHouseholdTask(homeId))
                        },
                        onTrackBill = { homeId ->
                            navController.navigate(ChildRoutes.addBill(homeId))
                        },
                        onTrackPackage = { homeId ->
                            navController.navigate(ChildRoutes.logPackage(homeId))
                        },
                        onSendMail = {
                            navController.navigate(ChildRoutes.CEREMONIAL_MAIL)
                        },
                    )
                }
                composable(
                    route = ChildRoutes.HOME_BILLS,
                    arguments = listOf(navArgument(BILLS_HOME_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    // Launch cut #7 (Household extras): hidden for the first launch.
                    if (!LaunchFeatures.householdExtras) return@composable LaunchCutPlaceholder("Bills", navController)
                    val homeId = entry.arguments?.getString(BILLS_HOME_ID_KEY).orEmpty()
                    BillsListScreen(
                        onOpenBill = { billId ->
                            navController.navigate(ChildRoutes.billDetail(homeId, billId))
                        },
                        onAddBill = { navController.navigate(ChildRoutes.addBill(homeId)) },
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.BILL_DETAIL,
                    arguments =
                        listOf(
                            navArgument(BILL_DETAIL_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument(BILL_DETAIL_BILL_ID_KEY) { type = NavType.StringType },
                        ),
                ) { entry ->
                    // Launch cut #7 (Household extras): hidden for the first launch.
                    if (!LaunchFeatures.householdExtras) return@composable LaunchCutPlaceholder("Bills", navController)
                    val homeId = entry.arguments?.getString(BILL_DETAIL_HOME_ID_KEY).orEmpty()
                    val billId = entry.arguments?.getString(BILL_DETAIL_BILL_ID_KEY).orEmpty()
                    BillDetailScreen(
                        onBack = { navController.popBackStack() },
                        onEdit = {
                            navController.navigate(ChildRoutes.editBill(homeId, billId))
                        },
                    )
                }
                composable(
                    route = ChildRoutes.ADD_BILL,
                    arguments = listOf(navArgument(ADD_BILL_HOME_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    // Launch cut #7 (Household extras): hidden for the first launch.
                    if (!LaunchFeatures.householdExtras) return@composable LaunchCutPlaceholder("Bills", navController)
                    val homeId = entry.arguments?.getString(ADD_BILL_HOME_ID_KEY).orEmpty()
                    AddBillWizardScreen(
                        onClose = { navController.popBackStack() },
                        onCreated = { billId ->
                            // Replace the wizard with the bill detail so Back
                            // returns to the Bills list, not the success step.
                            navController.popBackStack()
                            navController.navigate(ChildRoutes.billDetail(homeId, billId))
                        },
                    )
                }
                composable(
                    route = ChildRoutes.EDIT_BILL,
                    arguments =
                        listOf(
                            navArgument(ADD_BILL_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument(ADD_BILL_BILL_ID_KEY) { type = NavType.StringType },
                        ),
                ) {
                    // Launch cut #7 (Household extras): hidden for the first launch.
                    if (!LaunchFeatures.householdExtras) return@composable LaunchCutPlaceholder("Bills", navController)
                    AddBillWizardScreen(
                        onClose = { navController.popBackStack() },
                        onCreated = { _ ->
                            // Unreachable in edit mode — wizard emits
                            // `Updated` on save instead of `Created`.
                            navController.popBackStack()
                        },
                        onUpdated = { _ ->
                            // Pop the wizard so the bill detail (already on
                            // the stack underneath) becomes visible again.
                            navController.popBackStack()
                        },
                    )
                }
                composable(
                    route = ChildRoutes.HOME_PETS,
                    arguments = listOf(navArgument(PETS_LIST_HOME_ID_KEY) { type = NavType.StringType }),
                ) {
                    // Launch cut #7 (Household extras): hidden for the first launch.
                    if (!LaunchFeatures.householdExtras) return@composable LaunchCutPlaceholder("Pets", navController)
                    PetsListScreen(onBack = { navController.popBackStack() })
                }
                composable(
                    route = ChildRoutes.HOME_CALENDAR,
                    arguments =
                        listOf(navArgument(HOME_CALENDAR_HOME_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    // Launch cuts #7/#5 (Household extras + Public scheduling): the home calendar carries scheduling tools.
                    if (!(LaunchFeatures.householdExtras && LaunchFeatures.publicScheduling)) {
                        return@composable LaunchCutPlaceholder("Home calendar", navController)
                    }
                    val homeId = entry.arguments?.getString(HOME_CALENDAR_HOME_ID_KEY).orEmpty()
                    HomeCalendarScreen(
                        onAddEvent = {
                            navController.navigate(ChildRoutes.addCalendarEvent(homeId = homeId))
                        },
                        onOpenEvent = { eventId ->
                            navController.navigate(
                                ChildRoutes.calendarEventDetail(homeId = homeId, eventId = eventId),
                            )
                        },
                        onNavigate = { route -> navController.navigate(route) },
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.ADD_CALENDAR_EVENT,
                    arguments =
                        listOf(
                            navArgument(ADD_EVENT_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument(ADD_EVENT_EVENT_ID_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                            navArgument(ADD_EVENT_PREFILLED_CATEGORY_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                        ),
                ) { entry ->
                    // Launch cuts #7/#5 (Household extras + Public scheduling): the home calendar carries scheduling tools.
                    if (!(LaunchFeatures.householdExtras && LaunchFeatures.publicScheduling)) {
                        return@composable LaunchCutPlaceholder("Home calendar", navController)
                    }
                    val homeId = entry.arguments?.getString(ADD_EVENT_HOME_ID_KEY).orEmpty()
                    AddEventFormScreen(
                        onClose = { navController.popBackStack() },
                        onCommit = { commit ->
                            when (commit) {
                                is AddEventCommit.Created -> {
                                    navController.popBackStack()
                                    navController.navigate(
                                        ChildRoutes.calendarEventDetail(
                                            homeId = homeId,
                                            eventId = commit.eventId,
                                        ),
                                    )
                                }
                                is AddEventCommit.Updated -> {
                                    // Replace the form AND the stale detail with
                                    // a fresh detail so the re-fetched event
                                    // shows the updated fields.
                                    navController.navigate(
                                        ChildRoutes.calendarEventDetail(
                                            homeId = homeId,
                                            eventId = commit.eventId,
                                        ),
                                    ) {
                                        popUpTo(ChildRoutes.CALENDAR_EVENT_DETAIL) {
                                            inclusive = true
                                        }
                                    }
                                }
                            }
                        },
                    )
                }
                composable(
                    route = ChildRoutes.CALENDAR_EVENT_DETAIL,
                    arguments =
                        listOf(
                            navArgument(EVENT_DETAIL_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument(EVENT_DETAIL_EVENT_ID_KEY) { type = NavType.StringType },
                        ),
                ) { entry ->
                    // Launch cuts #7/#5 (Household extras + Public scheduling): the home calendar carries scheduling tools.
                    if (!(LaunchFeatures.householdExtras && LaunchFeatures.publicScheduling)) {
                        return@composable LaunchCutPlaceholder("Home calendar", navController)
                    }
                    val homeId = entry.arguments?.getString(EVENT_DETAIL_HOME_ID_KEY).orEmpty()
                    EventDetailScreen(
                        onBack = { navController.popBackStack() },
                        onEdit = { event ->
                            navController.navigate(
                                ChildRoutes.addCalendarEvent(
                                    homeId = homeId,
                                    eventId = event.id,
                                    prefilledCategory = event.eventType,
                                ),
                            )
                        },
                    )
                }
                // ── Calendarly scheduling (A0) — pre-stubbed routes; feature streams fill the bodies ──
                composable(SchedulingRoutes.HUB_WITH_OWNER, arguments = schedulingOwnerNavArgs()) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    SchedulingHubScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.SETUP_WIZARD) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    FirstRunWizardScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    SchedulingRoutes.SETTINGS,
                    arguments = schedulingOwnerNavArgs(),
                ) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    SchedulingSettingsRootScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    SchedulingRoutes.NOTIFICATIONS,
                    arguments = schedulingOwnerNavArgs(),
                ) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    NotificationPrefsScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    SchedulingRoutes.ONBOARDING,
                    arguments = listOf(optionalStringNavArg(SchedulingRoutes.ARG_FLOW)) + schedulingOwnerNavArgs(),
                ) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    OnboardingHomeBusinessScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    SchedulingRoutes.EVENT_TYPE_LIST,
                    arguments = schedulingOwnerNavArgs(),
                ) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    EventTypeListScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    route = SchedulingRoutes.EVENT_TYPE_EDITOR,
                    arguments = listOf(navArgument(SchedulingRoutes.ARG_EVENT_TYPE_ID) { type = NavType.StringType }),
                ) { entry ->
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    EventTypeEditorScreen(
                        eventTypeId = entry.arguments?.getString(SchedulingRoutes.ARG_EVENT_TYPE_ID).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    route = SchedulingRoutes.INTAKE_QUESTIONS_EDITOR,
                    arguments = listOf(navArgument(SchedulingRoutes.ARG_EVENT_TYPE_ID) { type = NavType.StringType }),
                ) { entry ->
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    IntakeQuestionsEditorScreen(
                        eventTypeId = entry.arguments?.getString(SchedulingRoutes.ARG_EVENT_TYPE_ID).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.CONNECTED_CALENDARS) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    ConnectedCalendarsScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.AVAILABILITY_LIST) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    AvailabilityListScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    route = SchedulingRoutes.WEEKLY_HOURS_EDITOR,
                    arguments = listOf(navArgument(SchedulingRoutes.ARG_SCHEDULE_ID) { type = NavType.StringType }),
                ) { entry ->
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    WeeklyHoursEditorScreen(
                        scheduleId = entry.arguments?.getString(SchedulingRoutes.ARG_SCHEDULE_ID).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    route = SchedulingRoutes.DATE_OVERRIDES,
                    arguments = listOf(navArgument(SchedulingRoutes.ARG_SCHEDULE_ID) { type = NavType.StringType }),
                ) { entry ->
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    DateOverridesScreen(
                        scheduleId = entry.arguments?.getString(SchedulingRoutes.ARG_SCHEDULE_ID).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    SchedulingRoutes.BOOKING_LIMITS_ROUTE,
                    arguments = schedulingOwnerNavArgs() + optionalStringNavArg(SchedulingRoutes.ARG_EVENT_TYPE_ID),
                ) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    BookingLimitsScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    SchedulingRoutes.BLOCK_OFF_TIME_ROUTE,
                    arguments = listOf(optionalStringNavArg(SchedulingRoutes.ARG_DATE)),
                ) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    BlockOffTimeScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    SchedulingRoutes.BOOKING_PAGE_MANAGE,
                    arguments = schedulingOwnerNavArgs(),
                ) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    BookingPageManageScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    SchedulingRoutes.PUBLIC_PAGE_PREVIEW,
                    arguments = schedulingOwnerNavArgs(),
                ) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    PublicPagePreviewScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.ONE_OFF_LINK_GENERATOR, arguments = schedulingOwnerNavArgs()) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    OneOffLinkGeneratorScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    route = SchedulingRoutes.PUBLIC_BOOKING,
                    arguments =
                        listOf(
                            navArgument(SchedulingRoutes.ARG_SLUG) { type = NavType.StringType },
                            navArgument(SchedulingRoutes.ARG_SERVICE) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            optionalStringNavArg(SchedulingRoutes.ARG_OPENING_HOST),
                            optionalStringNavArg(SchedulingRoutes.ARG_SLOT),
                            optionalStringNavArg(SchedulingRoutes.ARG_MINUTES),
                            optionalStringNavArg(SchedulingRoutes.ARG_PREFERRED_DAY),
                            optionalStringNavArg(SchedulingRoutes.ARG_PUBLIC_HOST),
                            optionalStringNavArg(SchedulingRoutes.ARG_PUBLIC_EVENT),
                        ),
                ) { entry ->
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    BookerLandingScreen(
                        slug = entry.arguments?.getString(SchedulingRoutes.ARG_SLUG).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                        onMessage = { navController.openBookedBusinessChat(it, leaving = entry.destination.id) },
                        onManage = { navController.leaveFor(SchedulingRoutes.manageBooking(it), leaving = entry.destination.id) },
                        otherWays =
                            OtherWaysDoors(
                                onOpenChat = { navController.navigate(ChildRoutes.businessChat(it)) },
                                onOpenBusiness = { username, itemId ->
                                    val opening = StorefrontOpening(itemId = itemId, marksItem = true)
                                    navController.navigate(ChildRoutes.businessProfile(username, opening = opening))
                                },
                            ),
                    )
                }
                composable(
                    route = SchedulingRoutes.PUBLIC_BOOKING_ONEOFF,
                    arguments = listOf(navArgument(SchedulingRoutes.ARG_ONEOFF_TOKEN) { type = NavType.StringType }),
                ) { entry ->
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    BookerLandingScreen(
                        oneOffToken = entry.arguments?.getString(SchedulingRoutes.ARG_ONEOFF_TOKEN).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                        onMessage = { navController.openBookedBusinessChat(it, leaving = entry.destination.id) },
                        onManage = { navController.leaveFor(SchedulingRoutes.manageBooking(it), leaving = entry.destination.id) },
                    )
                }
                composable(
                    route = SchedulingRoutes.MANAGE_BOOKING,
                    arguments = listOf(navArgument(SchedulingRoutes.ARG_MANAGE_TOKEN) { type = NavType.StringType }),
                ) { entry ->
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    ManageBookingScreen(
                        manageToken = entry.arguments?.getString(SchedulingRoutes.ARG_MANAGE_TOKEN).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                        onBookAgain = { navController.leaveFor(SchedulingRoutes.publicBooking(it), leaving = entry.destination.id) },
                    )
                }
                composable(SchedulingRoutes.MY_BOOKINGS) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    // My bookings lives in "Orders, bookings & rewards" now: its route and links open the hub on Bookings.
                    ActivityHub(navController, ActivitySegment.Bookings, rewardsOn)
                }
                composable(SchedulingRoutes.OPEN_IN_APP_INTERSTITIAL) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    OpenInAppInterstitialScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.RECURRING_SETUP) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    RecurringSetupScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(route = SchedulingRoutes.BOOKINGS_INBOX_ROUTE, arguments = schedulingOwnerNavArgs()) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    BookingsInboxScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(route = SchedulingRoutes.MY_DAY, arguments = schedulingOwnerNavArgs()) { entry ->
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    val id = entry.arguments?.getString(SchedulingRoutes.ARG_OWNER_ID)
                    MyDayScreen(
                        businessName = switcherState.businesses.firstOrNull { it.id == id }?.title,
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(route = SchedulingRoutes.MY_DAY_VISIT, arguments = schedulingOwnerNavArgs()) { entry ->
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    val id = entry.arguments?.getString(SchedulingRoutes.ARG_OWNER_ID)
                    MyDayVisitScreen(
                        businessName = switcherState.businesses.firstOrNull { it.id == id }?.title,
                        // By name: it closes by itself too, and may not take the day under it along.
                        onBack = { navController.popBackStack(SchedulingRoutes.MY_DAY_VISIT, inclusive = true) },
                    )
                }
                // Launch cut #5 (Public scheduling): hidden for the first launch.
                if (LaunchFeatures.publicScheduling) moveDayRoute(navController, schedulingOwnerNavArgs())
                // Launch cut #5 (Public scheduling): hidden for the first launch.
                if (LaunchFeatures.publicScheduling) walkInLineRoute(navController, schedulingOwnerNavArgs())
                composable(
                    route = SchedulingRoutes.BOOKING_DETAIL,
                    arguments =
                        listOf(navArgument(SchedulingRoutes.ARG_BOOKING_ID) { type = NavType.StringType }) +
                            schedulingOwnerNavArgs(),
                ) { entry ->
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    BookingDetailScreen(
                        bookingId = entry.arguments?.getString(SchedulingRoutes.ARG_BOOKING_ID).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                        onOpenChat = { chat ->
                            val initials = initialsFromName(chat.customerName)
                            navController.navigate(
                                if (chat.asBusinessUserId == null) {
                                    ChildRoutes.chatConversationFromPicker(chat.customerId, chat.customerName, initials, false, null)
                                } else {
                                    ChildRoutes.chatConversationRoom(chat.roomId, chat.customerName, initials, false, chat.asBusinessUserId)
                                },
                            )
                        },
                    )
                }
                composable(SchedulingRoutes.BOOKING_SEARCH) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    BookingSearchFilterScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    route = SchedulingRoutes.GROUP_ROSTER,
                    arguments = listOf(navArgument(SchedulingRoutes.ARG_BOOKING_ID) { type = NavType.StringType }),
                ) { entry ->
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    GroupRosterScreen(
                        bookingId = entry.arguments?.getString(SchedulingRoutes.ARG_BOOKING_ID).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    SchedulingRoutes.MANUAL_BOOKING,
                    arguments = schedulingOwnerNavArgs() + optionalStringNavArg(SchedulingRoutes.ARG_FROM_BOOKING),
                ) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    ManualBookingScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    SchedulingRoutes.WAITLIST,
                    arguments = schedulingOwnerNavArgs() + optionalStringNavArg(SchedulingRoutes.ARG_EVENT_TYPE_ID),
                ) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    WaitlistScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    route = SchedulingRoutes.POST_MEETING_FOLLOWUP,
                    arguments = listOf(navArgument(SchedulingRoutes.ARG_BOOKING_ID) { type = NavType.StringType }),
                ) { entry ->
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    PostMeetingFollowupScreen(
                        bookingId = entry.arguments?.getString(SchedulingRoutes.ARG_BOOKING_ID).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    SchedulingRoutes.HOUSEHOLD_AVAILABILITY,
                    arguments = listOf(schedulingHomeNavArg()),
                ) {
                    // Launch cuts #5/#7 (Public scheduling + Household extras): home scheduling tools need both.
                    if (!(LaunchFeatures.publicScheduling && LaunchFeatures.householdExtras)) {
                        return@composable LaunchCutPlaceholder("Scheduling", navController)
                    }
                    HouseholdAvailabilityScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.PERMISSION_GATED_SCHEDULER) {
                    // Launch cuts #5/#7 (Public scheduling + Household extras): home scheduling tools need both.
                    if (!(LaunchFeatures.publicScheduling && LaunchFeatures.householdExtras)) {
                        return@composable LaunchCutPlaceholder("Scheduling", navController)
                    }
                    PermissionGatedSchedulerScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.FIND_A_TIME) {
                    // Launch cuts #5/#7 (Public scheduling + Household extras): home scheduling tools need both.
                    if (!(LaunchFeatures.publicScheduling && LaunchFeatures.householdExtras)) {
                        return@composable LaunchCutPlaceholder("Scheduling", navController)
                    }
                    FindATimeSetupScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.FIND_A_TIME_SLOTS) {
                    // Launch cuts #5/#7 (Public scheduling + Household extras): home scheduling tools need both.
                    if (!(LaunchFeatures.publicScheduling && LaunchFeatures.householdExtras)) {
                        return@composable LaunchCutPlaceholder("Scheduling", navController)
                    }
                    SuggestedSlotsScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    route = SchedulingRoutes.MEMBER_POLL_RESPONSE,
                    arguments = listOf(navArgument(SchedulingRoutes.ARG_POLL_ID) { type = NavType.StringType }),
                ) { entry ->
                    // Launch cuts #5/#7 (Public scheduling + Household extras): home scheduling tools need both.
                    if (!(LaunchFeatures.publicScheduling && LaunchFeatures.householdExtras)) {
                        return@composable LaunchCutPlaceholder("Scheduling", navController)
                    }
                    MemberPollResponseScreen(
                        pollId = entry.arguments?.getString(SchedulingRoutes.ARG_POLL_ID).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.WHOS_FREE) {
                    // Launch cuts #5/#7 (Public scheduling + Household extras): home scheduling tools need both.
                    if (!(LaunchFeatures.publicScheduling && LaunchFeatures.householdExtras)) {
                        return@composable LaunchCutPlaceholder("Scheduling", navController)
                    }
                    WhosFreeScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    SchedulingRoutes.RESOURCE_LIST,
                    arguments = listOf(schedulingHomeNavArg()),
                ) {
                    // Launch cuts #5/#7 (Public scheduling + Household extras): home scheduling tools need both.
                    if (!(LaunchFeatures.publicScheduling && LaunchFeatures.householdExtras)) {
                        return@composable LaunchCutPlaceholder("Scheduling", navController)
                    }
                    ResourceListScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    route = SchedulingRoutes.RESOURCE_EDITOR,
                    arguments =
                        listOf(
                            navArgument(SchedulingRoutes.ARG_RESOURCE_ID) { type = NavType.StringType },
                            schedulingHomeNavArg(),
                        ),
                ) { entry ->
                    // Launch cuts #5/#7 (Public scheduling + Household extras): home scheduling tools need both.
                    if (!(LaunchFeatures.publicScheduling && LaunchFeatures.householdExtras)) {
                        return@composable LaunchCutPlaceholder("Scheduling", navController)
                    }
                    ResourceEditorScreen(
                        resourceId = entry.arguments?.getString(SchedulingRoutes.ARG_RESOURCE_ID).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    route = SchedulingRoutes.RESOURCE_DETAIL,
                    arguments =
                        listOf(
                            navArgument(SchedulingRoutes.ARG_RESOURCE_ID) { type = NavType.StringType },
                            schedulingHomeNavArg(),
                        ),
                ) { entry ->
                    // Launch cuts #5/#7 (Public scheduling + Household extras): home scheduling tools need both.
                    if (!(LaunchFeatures.publicScheduling && LaunchFeatures.householdExtras)) {
                        return@composable LaunchCutPlaceholder("Scheduling", navController)
                    }
                    ResourceDetailScreen(
                        resourceId = entry.arguments?.getString(SchedulingRoutes.ARG_RESOURCE_ID).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    route = SchedulingRoutes.BOOK_RESOURCE,
                    arguments =
                        listOf(
                            navArgument(SchedulingRoutes.ARG_RESOURCE_ID) { type = NavType.StringType },
                            schedulingHomeNavArg(),
                        ),
                ) { entry ->
                    // Launch cuts #5/#7 (Public scheduling + Household extras): home scheduling tools need both.
                    if (!(LaunchFeatures.publicScheduling && LaunchFeatures.householdExtras)) {
                        return@composable LaunchCutPlaceholder("Scheduling", navController)
                    }
                    BookResourceScreen(
                        resourceId = entry.arguments?.getString(SchedulingRoutes.ARG_RESOURCE_ID).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    SchedulingRoutes.VISIT_SETUP,
                    arguments = listOf(schedulingHomeNavArg()),
                ) {
                    // Launch cuts #5/#7 (Public scheduling + Household extras): home scheduling tools need both.
                    if (!(LaunchFeatures.publicScheduling && LaunchFeatures.householdExtras)) {
                        return@composable LaunchCutPlaceholder("Scheduling", navController)
                    }
                    VisitSetupScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    route = SchedulingRoutes.VISIT_DETAIL,
                    arguments =
                        listOf(
                            navArgument(SchedulingRoutes.ARG_VISIT_ID) { type = NavType.StringType },
                            schedulingHomeNavArg(),
                        ),
                ) { entry ->
                    // Launch cuts #5/#7 (Public scheduling + Household extras): home scheduling tools need both.
                    if (!(LaunchFeatures.publicScheduling && LaunchFeatures.householdExtras)) {
                        return@composable LaunchCutPlaceholder("Scheduling", navController)
                    }
                    VisitDetailScreen(
                        visitId = entry.arguments?.getString(SchedulingRoutes.ARG_VISIT_ID).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.BUSINESS_SCHEDULING_SETTINGS, arguments = schedulingOwnerNavArgs()) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    BusinessSchedulingSettingsScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.BUSINESS_RESOURCES, arguments = schedulingOwnerNavArgs()) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    BusinessResourcesScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.TEAM_BOOKING_AVAILABILITY, arguments = schedulingOwnerNavArgs()) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    TeamBookingAvailabilityScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    route = SchedulingRoutes.COLLECTIVE_EVENT_SETUP,
                    arguments =
                        listOf(navArgument(SchedulingRoutes.ARG_EVENT_TYPE_ID) { type = NavType.StringType }) +
                            schedulingOwnerNavArgs(),
                ) { entry ->
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    CollectiveEventSetupScreen(
                        eventTypeId = entry.arguments?.getString(SchedulingRoutes.ARG_EVENT_TYPE_ID).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    route = SchedulingRoutes.MEMBER_WORKING_HOURS,
                    arguments =
                        listOf(navArgument(SchedulingRoutes.ARG_MEMBER_ID) { type = NavType.StringType }) +
                            schedulingOwnerNavArgs(),
                ) { entry ->
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    MemberWorkingHoursScreen(
                        memberId = entry.arguments?.getString(SchedulingRoutes.ARG_MEMBER_ID).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.PAYMENTS_SETUP) {
                    PaymentsSetupScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.PAYOUTS) {
                    PayoutsEarningsScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    SchedulingRoutes.CANCELLATION_REFUND_POLICY,
                    arguments = schedulingOwnerNavArgs(),
                ) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    CancellationRefundPolicyScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.PACKAGES_LIST, arguments = schedulingOwnerNavArgs()) {
                    SchedulingPackagesListScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    route = SchedulingRoutes.PACKAGE_EDITOR,
                    arguments = listOf(navArgument(SchedulingRoutes.ARG_PACKAGE_ID) { type = NavType.StringType }),
                ) { entry ->
                    PackageEditorScreen(
                        packageId = entry.arguments?.getString(SchedulingRoutes.ARG_PACKAGE_ID).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    route = SchedulingRoutes.BUY_PACKAGE,
                    arguments =
                        listOf(
                            navArgument(SchedulingRoutes.ARG_PACKAGE_ID) { type = NavType.StringType },
                            optionalStringNavArg(SchedulingRoutes.ARG_SLUG),
                        ),
                ) { entry ->
                    BuyPackageScreen(
                        packageId = entry.arguments?.getString(SchedulingRoutes.ARG_PACKAGE_ID).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.MY_PACKAGES) {
                    MyPackagesScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.INVOICES_LIST) {
                    InvoicesListScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    route = SchedulingRoutes.INVOICE_DETAIL,
                    arguments = listOf(navArgument(SchedulingRoutes.ARG_INVOICE_ID) { type = NavType.StringType }),
                ) { entry ->
                    SchedulingInvoiceDetailScreen(
                        invoiceId = entry.arguments?.getString(SchedulingRoutes.ARG_INVOICE_ID).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    SchedulingRoutes.REMINDERS_QUICK_SETUP,
                    arguments = schedulingOwnerNavArgs(),
                ) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    RemindersQuickSetupScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    SchedulingRoutes.WORKFLOWS_LIST,
                    arguments = schedulingOwnerNavArgs(),
                ) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    WorkflowsListScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    route = SchedulingRoutes.WORKFLOW_EDITOR,
                    arguments =
                        listOf(navArgument(SchedulingRoutes.ARG_WORKFLOW_ID) { type = NavType.StringType }) +
                            schedulingOwnerNavArgs(),
                ) { entry ->
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    WorkflowEditorScreen(
                        workflowId = entry.arguments?.getString(SchedulingRoutes.ARG_WORKFLOW_ID).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    route = SchedulingRoutes.MESSAGE_TEMPLATE_EDITOR,
                    arguments =
                        listOf(navArgument(SchedulingRoutes.ARG_TEMPLATE_ID) { type = NavType.StringType }) +
                            schedulingOwnerNavArgs(),
                ) { entry ->
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    MessageTemplateEditorScreen(
                        templateId = entry.arguments?.getString(SchedulingRoutes.ARG_TEMPLATE_ID).orEmpty(),
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    SchedulingRoutes.TEMPLATE_LIBRARY,
                    arguments = schedulingOwnerNavArgs(),
                ) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    TemplateLibraryScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.INSIGHTS_DASHBOARD) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    InsightsDashboardScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.EVENT_TYPE_PERFORMANCE) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    EventTypePerformanceScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.NO_SHOW_REPORT) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    NoShowReportScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.TEAM_PERFORMANCE) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    TeamPerformanceScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(SchedulingRoutes.NOTIFICATION_PERMISSION_PROMPT) {
                    // Launch cut #5 (Public scheduling): hidden for the first launch.
                    if (!LaunchFeatures.publicScheduling) return@composable LaunchCutPlaceholder("Scheduling", navController)
                    NotificationPermissionPromptScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    route = ChildRoutes.HOME_EMERGENCY,
                    arguments = listOf(navArgument(EMERGENCY_HOME_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    val homeId = entry.arguments?.getString(EMERGENCY_HOME_ID_KEY).orEmpty()
                    EmergencyInfoScreen(
                        onAction = { dto ->
                            navController.navigate(ChildRoutes.emergencyItem(homeId, dto.id))
                        },
                        onAdd = { navController.navigate(ChildRoutes.addEmergencyInfo(homeId)) },
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.ADD_EMERGENCY_INFO,
                    arguments =
                        listOf(navArgument(ADD_EMERGENCY_HOME_ID_KEY) { type = NavType.StringType }),
                ) {
                    AddEmergencyInfoFormScreen(
                        onClose = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.EDIT_EMERGENCY_INFO,
                    arguments =
                        listOf(
                            navArgument(ADD_EMERGENCY_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument(ADD_EMERGENCY_ITEM_ID_KEY) { type = NavType.StringType },
                        ),
                ) {
                    AddEmergencyInfoFormScreen(
                        onClose = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.EMERGENCY_ITEM,
                    arguments =
                        listOf(
                            navArgument(EMERGENCY_DETAIL_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument(EMERGENCY_DETAIL_ITEM_ID_KEY) { type = NavType.StringType },
                        ),
                ) { entry ->
                    val homeId = entry.arguments?.getString(EMERGENCY_DETAIL_HOME_ID_KEY).orEmpty()
                    val emergencyId = entry.arguments?.getString(EMERGENCY_DETAIL_ITEM_ID_KEY).orEmpty()
                    EmergencyInfoDetailScreen(
                        onBack = { navController.popBackStack() },
                        onEdit = {
                            navController.navigate(ChildRoutes.editEmergencyInfo(homeId, emergencyId))
                        },
                    )
                }
                composable(
                    route = ChildRoutes.HOME_PACKAGES,
                    arguments = listOf(navArgument(PACKAGES_HOME_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    // Launch cut #7 (Household extras): hidden for the first launch.
                    if (!LaunchFeatures.householdExtras) return@composable LaunchCutPlaceholder("Packages", navController)
                    val homeId = entry.arguments?.getString(PACKAGES_HOME_ID_KEY).orEmpty()
                    PackagesListScreen(
                        currentUserId = null,
                        memberLookup = { null },
                        onOpenPackage = { packageId ->
                            navController.navigate(ChildRoutes.packageDetail(homeId, packageId))
                        },
                        onLogPackage = { navController.navigate(ChildRoutes.logPackage(homeId)) },
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.HOME_POLLS,
                    arguments = listOf(navArgument(POLLS_HOME_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    // Launch cut #7 (Household extras): hidden for the first launch.
                    if (!LaunchFeatures.householdExtras) return@composable LaunchCutPlaceholder("Polls", navController)
                    val homeId = entry.arguments?.getString(POLLS_HOME_ID_KEY).orEmpty()
                    PollsListScreen(
                        onOpenPoll = { pollId ->
                            navController.navigate(ChildRoutes.pollDetail(homeId, pollId))
                        },
                        onStartPoll = {
                            navController.navigate(ChildRoutes.startPoll(homeId))
                        },
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.START_POLL,
                    arguments = listOf(navArgument(START_POLL_HOME_ID_KEY) { type = NavType.StringType }),
                ) {
                    // Launch cut #7 (Household extras): hidden for the first launch.
                    if (!LaunchFeatures.householdExtras) return@composable LaunchCutPlaceholder("Polls", navController)
                    StartPollFormScreen(
                        onClose = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.HOME_DOCS,
                    arguments = listOf(navArgument(DOCUMENTS_HOME_ID_KEY) { type = NavType.StringType }),
                ) {
                    val docsHomeId = it.arguments?.getString(DOCUMENTS_HOME_ID_KEY).orEmpty()
                    SensitiveScreenGuard(reason = DOCUMENTS_GUARD_REASON, onRejected = { navController.popBackStack() }) {
                        DocumentsScreen(
                            onOpenDocument = { dto ->
                                navController.navigate(ChildRoutes.documentDetail(dto.homeId, dto.id))
                            },
                            onUpload = {
                                navController.navigate(ChildRoutes.uploadDocument(docsHomeId))
                            },
                            onSearch = { navController.navigate(ChildRoutes.documentSearch(docsHomeId)) },
                            onExport = { navController.navigate(ChildRoutes.placeholder("Export documents")) },
                            onDocumentAction = { dto, _ ->
                                navController.navigate(ChildRoutes.documentDetail(dto.homeId, dto.id))
                            },
                            onBack = { navController.popBackStack() },
                        )
                    }
                }
                composable(
                    route = ChildRoutes.DOCUMENT_SEARCH,
                    arguments = listOf(navArgument(DOCUMENTS_HOME_ID_KEY) { type = NavType.StringType }),
                ) {
                    SensitiveScreenGuard(reason = DOCUMENTS_GUARD_REASON, onRejected = { navController.popBackStack() }) {
                        DocumentSearchScreen(
                            onOpenDocument = { dto ->
                                navController.navigate(ChildRoutes.documentDetail(dto.homeId, dto.id))
                            },
                            onCancel = { navController.popBackStack() },
                        )
                    }
                }
                composable(
                    route = ChildRoutes.UPLOAD_DOCUMENT,
                    arguments = listOf(navArgument(UPLOAD_DOCUMENT_HOME_ID_KEY) { type = NavType.StringType }),
                ) {
                    UploadDocumentFormScreen(
                        onClose = { navController.popBackStack() },
                        onUploaded = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.DOCUMENT_DETAIL,
                    arguments =
                        listOf(
                            navArgument(DOCUMENT_DETAIL_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument(DOCUMENT_DETAIL_DOC_ID_KEY) { type = NavType.StringType },
                        ),
                ) {
                    SensitiveScreenGuard(reason = DOCUMENTS_GUARD_REASON, onRejected = { navController.popBackStack() }) {
                        DocumentDetailScreen(
                            onBack = { navController.popBackStack() },
                        )
                    }
                }
                composable(
                    route = ChildRoutes.POLL_DETAIL,
                    arguments =
                        listOf(
                            navArgument(POLL_DETAIL_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument(POLL_DETAIL_POLL_ID_KEY) { type = NavType.StringType },
                        ),
                ) {
                    // Launch cut #7 (Household extras): hidden for the first launch.
                    if (!LaunchFeatures.householdExtras) return@composable LaunchCutPlaceholder("Polls", navController)
                    PollDetailScreen(
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.ACCESS_CODES,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.ACCESS_CODES_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument(ChildRoutes.ACCESS_CODES_HOME_NAME_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                        ),
                ) { backStackEntry ->
                    val homeIdArg = backStackEntry.arguments?.getString(ChildRoutes.ACCESS_CODES_HOME_ID_KEY).orEmpty()
                    SensitiveScreenGuard(reason = ACCESS_CODES_GUARD_REASON, onRejected = { navController.popBackStack() }) {
                        AccessCodesScreen(
                            onAddCode = { category ->
                                navController.navigate(
                                    ChildRoutes.editAccessCode(
                                        homeId = homeIdArg,
                                        secretId = null,
                                        category = category?.wire,
                                    ),
                                )
                            },
                            onEditCode = { secretId ->
                                navController.navigate(
                                    ChildRoutes.editAccessCode(
                                        homeId = homeIdArg,
                                        secretId = secretId,
                                        category = null,
                                    ),
                                )
                            },
                            onSearch = {
                                navController.navigate(ChildRoutes.accessCodesSearch(homeIdArg))
                            },
                            onBack = { navController.popBackStack() },
                        )
                    }
                }
                composable(
                    route = ChildRoutes.ACCESS_CODES_SEARCH,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.ACCESS_CODES_HOME_ID_KEY) { type = NavType.StringType },
                        ),
                ) { backStackEntry ->
                    val homeIdArg = backStackEntry.arguments?.getString(ChildRoutes.ACCESS_CODES_HOME_ID_KEY).orEmpty()
                    SensitiveScreenGuard(reason = ACCESS_CODES_GUARD_REASON, onRejected = { navController.popBackStack() }) {
                        AccessCodesSearchScreen(
                            onOpenCode = { secretId ->
                                navController.navigate(
                                    ChildRoutes.editAccessCode(
                                        homeId = homeIdArg,
                                        secretId = secretId,
                                        category = null,
                                    ),
                                )
                            },
                            onCancel = { navController.popBackStack() },
                        )
                    }
                }
                composable(
                    route = ChildRoutes.EDIT_ACCESS_CODE,
                    arguments =
                        listOf(
                            navArgument(EDIT_ACCESS_CODE_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument(EDIT_ACCESS_CODE_SECRET_ID_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                            navArgument(EDIT_ACCESS_CODE_CATEGORY_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                        ),
                ) { backStackEntry ->
                    // A new code shows nothing yet; only an existing one asks.
                    if (backStackEntry.arguments?.getString(EDIT_ACCESS_CODE_SECRET_ID_KEY) == null) {
                        return@composable EditAccessCodeFormScreen(onClose = { navController.popBackStack() })
                    }
                    SensitiveScreenGuard(reason = ACCESS_CODES_GUARD_REASON, onRejected = { navController.popBackStack() }) {
                        EditAccessCodeFormScreen(onClose = { navController.popBackStack() })
                    }
                }
                composable(
                    route = ChildRoutes.HOME_TASKS,
                    arguments = listOf(navArgument(HOUSEHOLD_TASKS_HOME_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    val homeId = entry.arguments?.getString(HOUSEHOLD_TASKS_HOME_ID_KEY).orEmpty()
                    HouseholdTasksListScreen(
                        onOpenTask = { taskId ->
                            navController.navigate(ChildRoutes.householdTaskDetail(homeId, taskId))
                        },
                        onAddTask = {
                            navController.navigate(ChildRoutes.addHouseholdTask(homeId))
                        },
                        onEditRecurring = { taskId ->
                            navController.navigate(ChildRoutes.editHouseholdTask(homeId, taskId))
                        },
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.HOUSEHOLD_TASK_DETAIL,
                    arguments =
                        listOf(
                            navArgument(ADD_HOUSEHOLD_TASK_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument(ADD_HOUSEHOLD_TASK_TASK_ID_KEY) { type = NavType.StringType },
                        ),
                ) { entry ->
                    val homeId = entry.arguments?.getString(ADD_HOUSEHOLD_TASK_HOME_ID_KEY).orEmpty()
                    val taskId = entry.arguments?.getString(ADD_HOUSEHOLD_TASK_TASK_ID_KEY).orEmpty()
                    HouseholdTaskDetailScreen(
                        onBack = { navController.popBackStack() },
                        onEdit = { navController.navigate(ChildRoutes.editHouseholdTask(homeId, taskId)) },
                        onOpenGig = { gigId -> navController.navigate(ChildRoutes.gigDetail(gigId)) },
                    )
                }
                composable(
                    route = ChildRoutes.ADD_HOUSEHOLD_TASK,
                    arguments = listOf(navArgument(ADD_HOUSEHOLD_TASK_HOME_ID_KEY) { type = NavType.StringType }),
                ) {
                    AddHouseholdTaskFormScreen(
                        onClose = { navController.popBackStack() },
                        onCreated = {
                            // Pop back to the tasks list; the list refreshes
                            // on next visit.
                            navController.popBackStack()
                        },
                    )
                }
                composable(
                    route = ChildRoutes.EDIT_HOUSEHOLD_TASK,
                    arguments =
                        listOf(
                            navArgument(ADD_HOUSEHOLD_TASK_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument(ADD_HOUSEHOLD_TASK_TASK_ID_KEY) { type = NavType.StringType },
                            navArgument("focusDueDate") {
                                type = NavType.BoolType
                                defaultValue = false
                            },
                        ),
                ) { entry ->
                    AddHouseholdTaskFormScreen(
                        onClose = { navController.popBackStack() },
                        focusDueDate = entry.arguments?.getBoolean("focusDueDate") == true,
                    )
                }
                composable(
                    route = ChildRoutes.HOME_MAINTENANCE,
                    arguments = listOf(navArgument(MAINTENANCE_HOME_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    val homeId =
                        entry.arguments?.getString(MAINTENANCE_HOME_ID_KEY) ?: ""
                    MaintenanceListScreen(
                        onOpenTask = { taskId ->
                            navController.navigate(ChildRoutes.maintenanceDetail(homeId, taskId))
                        },
                        onAddTask = {
                            navController.navigate(ChildRoutes.logMaintenance(homeId))
                        },
                        onBack = { navController.popBackStack() },
                        onOpenIssues = {
                            navController.navigate(ChildRoutes.homeIssues(homeId))
                        },
                    )
                }
                composable(
                    route = ChildRoutes.LOG_MAINTENANCE,
                    arguments = listOf(navArgument(LOG_MAINTENANCE_HOME_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    val homeId =
                        entry.arguments?.getString(LOG_MAINTENANCE_HOME_ID_KEY) ?: ""
                    LogMaintenanceFormScreen(
                        onClose = { navController.popBackStack() },
                        onSubmitted = { taskId ->
                            navController.popBackStack(
                                ChildRoutes.homeMaintenance(homeId),
                                inclusive = false,
                            )
                            navController.navigate(ChildRoutes.maintenanceDetail(homeId, taskId))
                        },
                    )
                }
                composable(
                    route = ChildRoutes.EDIT_MAINTENANCE,
                    arguments =
                        listOf(
                            navArgument(LOG_MAINTENANCE_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument(LOG_MAINTENANCE_TASK_ID_KEY) { type = NavType.StringType },
                        ),
                ) {
                    LogMaintenanceFormScreen(
                        onClose = { navController.popBackStack() },
                        onSubmitted = { _ -> navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.MAINTENANCE_DETAIL,
                    arguments =
                        listOf(
                            navArgument(MAINTENANCE_DETAIL_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument(MAINTENANCE_DETAIL_TASK_ID_KEY) { type = NavType.StringType },
                        ),
                ) { entry ->
                    val homeId = entry.arguments?.getString(MAINTENANCE_DETAIL_HOME_ID_KEY) ?: ""
                    val taskId = entry.arguments?.getString(MAINTENANCE_DETAIL_TASK_ID_KEY) ?: ""
                    MaintenanceDetailScreen(
                        onBack = { navController.popBackStack() },
                        onOpenDocument = { documentId ->
                            navController.navigate(ChildRoutes.documentDetail(homeId, documentId))
                        },
                        onEdit = {
                            navController.navigate(ChildRoutes.editMaintenance(homeId, taskId))
                        },
                    )
                }
                composable(
                    route = ChildRoutes.HOME_OWNERS,
                    arguments = listOf(navArgument(OWNERS_LIST_HOME_ID_KEY) { type = NavType.StringType }),
                ) {
                    OwnersListScreen(
                        onOpenInvite = { homeId ->
                            navController.navigate(ChildRoutes.inviteOwner(homeId, ""))
                        },
                        onOpenTransfer = { homeId ->
                            navController.navigate(ChildRoutes.transferOwnership(homeId))
                        },
                        onOpenClaimReview = { homeId ->
                            navController.navigate(ChildRoutes.homeClaimReview(homeId))
                        },
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.HOME_CLAIM_REVIEW,
                    arguments =
                        listOf(
                            navArgument(HOME_CLAIM_REVIEW_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument("reviewTab") {
                                type = NavType.StringType
                                defaultValue = "ownership"
                            },
                        ),
                ) {
                    HomeClaimReviewScreen(onBack = { navController.popBackStack() })
                }
                composable(
                    route = ChildRoutes.PACKAGE_DETAIL,
                    arguments =
                        listOf(
                            navArgument(PACKAGE_DETAIL_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument(PACKAGE_DETAIL_PACKAGE_ID_KEY) { type = NavType.StringType },
                        ),
                ) {
                    // Launch cut #7 (Household extras): hidden for the first launch.
                    if (!LaunchFeatures.householdExtras) return@composable LaunchCutPlaceholder("Packages", navController)
                    PackageDetailScreen(onBack = { navController.popBackStack() })
                }
                composable(
                    route = ChildRoutes.LOG_PACKAGE,
                    arguments = listOf(navArgument(LOG_PACKAGE_HOME_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    // Launch cut #7 (Household extras): hidden for the first launch.
                    if (!LaunchFeatures.householdExtras) return@composable LaunchCutPlaceholder("Packages", navController)
                    val homeId = entry.arguments?.getString(LOG_PACKAGE_HOME_ID_KEY).orEmpty()
                    LogPackageScreen(
                        onClose = { navController.popBackStack() },
                        onCreated = { packageId ->
                            // Replace the log-package destination with the
                            // new package's detail so Back returns to the
                            // Packages list, not the form.
                            navController.popBackStack()
                            navController.navigate(ChildRoutes.packageDetail(homeId, packageId))
                        },
                    )
                }
                composable(
                    route = ChildRoutes.HOME_MEMBERS,
                    arguments =
                        listOf(
                            navArgument(MEMBERS_LIST_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument(MEMBERS_LIST_TAB_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                        ),
                ) { entry ->
                    val homeId = entry.arguments?.getString(MEMBERS_LIST_HOME_ID_KEY).orEmpty()
                    MembersListScreen(
                        onBack = { navController.popBackStack() },
                        onLeaveHome = { navController.navigate(ChildRoutes.leaveHome(homeId)) },
                        // Guests tab "Add a guest": the guest-pass manager, which lists the new pass on return.
                        onAddGuest = { navController.navigate(ChildRoutes.guestPasses(homeId)) },
                        onReviewResidency = { navController.navigate(ChildRoutes.homeClaimReview(homeId, residency = true)) },
                        onOpenProfile = { userId -> navController.navigate(ChildRoutes.publicProfile(userId)) },
                    )
                }
                composable(
                    route = ChildRoutes.HOME_SETTINGS,
                    arguments = listOf(navArgument(HOME_SETTINGS_HOME_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    val homeId = entry.arguments?.getString(HOME_SETTINGS_HOME_ID_KEY).orEmpty()
                    HomeSettingsScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { route ->
                            when (route) {
                                HomeSettingsRoute.Address, HomeSettingsRoute.PropertyDetails ->
                                    navController.navigate(ChildRoutes.propertyDetails(homeId))
                                HomeSettingsRoute.Photos ->
                                    navController.navigate(ChildRoutes.homePhotos(homeId))
                                HomeSettingsRoute.Documents ->
                                    navController.navigate(ChildRoutes.homeDocs(homeId))
                                HomeSettingsRoute.AccessCodes ->
                                    navController.navigate(ChildRoutes.accessCodes(homeId, null))
                                HomeSettingsRoute.TrustedNeighbors ->
                                    navController.navigate(ChildRoutes.trustedNeighbors(homeId))
                                HomeSettingsRoute.Security ->
                                    navController.navigate(ChildRoutes.homeSecurity(homeId))
                                HomeSettingsRoute.OwnershipSecurity ->
                                    navController.navigate(ChildRoutes.homeOwnershipSecurity(homeId))
                                HomeSettingsRoute.People ->
                                    navController.navigate(ChildRoutes.homeMembers(homeId))
                                HomeSettingsRoute.Invite ->
                                    navController.navigate(ChildRoutes.homeMembers(homeId, MembersTab.INVITE))
                                HomeSettingsRoute.GuestPasses ->
                                    // A13.6 — the guest-pass manager
                                    // (Active / Past + revoke). The Add
                                    // Guest form is reachable from its FAB.
                                    navController.navigate(ChildRoutes.guestPasses(homeId))
                                HomeSettingsRoute.HomeNotifications ->
                                    navController.navigate(ChildRoutes.homeNotifications(homeId))
                                HomeSettingsRoute.LeaveHome ->
                                    navController.navigate(ChildRoutes.leaveHome(homeId))
                                HomeSettingsRoute.CancelClaim ->
                                    navController.navigate(ChildRoutes.cancelClaim(homeId))
                            }
                        },
                    )
                }
                composable(
                    route = ChildRoutes.HOME_SECURITY,
                    arguments = listOf(navArgument(HOME_SECURITY_HOME_ID_KEY) { type = NavType.StringType }),
                ) {
                    HomeSecurityScreen(onBack = { navController.popBackStack() })
                }
                composable(
                    route = ChildRoutes.HOME_OWNERSHIP_SECURITY,
                    arguments =
                        listOf(
                            navArgument(HOME_OWNERSHIP_SECURITY_HOME_ID_KEY) { type = NavType.StringType },
                        ),
                ) {
                    HomeOwnershipSecurityScreen(onBack = { navController.popBackStack() })
                }
                composable(
                    route = ChildRoutes.LEAVE_HOME,
                    arguments = listOf(navArgument(LEAVE_HOME_HOME_ID_KEY) { type = NavType.StringType }),
                ) {
                    LeaveHomeScreen(
                        onBack = { navController.popBackStack() },
                        onTransfer = { homeId -> navController.navigate(ChildRoutes.homeOwners(homeId)) },
                        onLeft = {
                            // Acknowledgement leaves the historical-removal view.
                            // Navigation changes no membership; destination readers
                            // determine current access independently of this receipt.
                            // The first of these screens underneath goes with everything above it; a notification
                            // can open Members with no dashboard under it.
                            listOf(ChildRoutes.HOME_DASHBOARD, ChildRoutes.HOME_SETTINGS, ChildRoutes.HOME_MEMBERS, ChildRoutes.LEAVE_HOME)
                                .any { navController.popBackStack(it, inclusive = true) }
                        },
                    )
                }
                composable(
                    route = ChildRoutes.CANCEL_CLAIM,
                    arguments = listOf(navArgument(CANCEL_CLAIM_HOME_ID_KEY) { type = NavType.StringType }),
                ) {
                    CancelClaimScreen(
                        onBack = { navController.popBackStack() },
                        onCancelled = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.HOME_PHOTOS,
                    arguments = listOf(navArgument(HOME_SETTINGS_HOME_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    val homeId = entry.arguments?.getString(HOME_SETTINGS_HOME_ID_KEY).orEmpty()
                    HomePhotosScreen(
                        onBack = { navController.popBackStack() },
                        onOpenDocuments = { navController.navigate(ChildRoutes.homeDocs(homeId)) },
                    )
                }
                composable(
                    route = ChildRoutes.TRUSTED_NEIGHBORS,
                    arguments = listOf(navArgument(HOME_SETTINGS_HOME_ID_KEY) { type = NavType.StringType }),
                ) {
                    TrustedNeighborsScreen(onBack = { navController.popBackStack() })
                }
                composable(
                    route = ChildRoutes.HOME_NOTIFICATIONS,
                    arguments = listOf(navArgument(HOME_SETTINGS_HOME_ID_KEY) { type = NavType.StringType }),
                ) {
                    HomeNotificationsScreen(onBack = { navController.popBackStack() })
                }
                composable(
                    route = ChildRoutes.PROPERTY_CORRECTION,
                    arguments = listOf(navArgument(PROPERTY_CORRECTION_HOME_ID_KEY) { type = NavType.StringType }),
                ) {
                    PropertyCorrectionScreen(onBack = { navController.popBackStack() })
                }
                composable(ChildRoutes.CARD_SHEET) {
                    // Launch cut #12 (cards), with #10 (Mailbox).
                    if (!LaunchFeatures.holidayCards || !LaunchFeatures.mailbox) {
                        return@composable LaunchCutPlaceholder("Cards", navController)
                    }
                    CardSheetScreen(
                        onOpen = { kind, going -> navController.navigate(ChildRoutes.card(kind, going)) },
                        onMade = { navController.navigate(ChildRoutes.cardPage(CARDS_MADE_SLUG)) },
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.CARD_PAGE,
                    arguments = listOf(navArgument(CardPageViewModel.SLUG_KEY) { type = NavType.StringType }),
                ) {
                    if (!LaunchFeatures.holidayCards || !LaunchFeatures.mailbox) {
                        return@composable LaunchCutPlaceholder("Cards", navController)
                    }
                    CardPageScreen(
                        onSheet = {
                            navController.popBackStack()
                            navController.navigate(ChildRoutes.CARD_SHEET) { launchSingleTop = true }
                        },
                        onBack = { navController.popBackStack() },
                    )
                }
                mailComposable(
                    navController,
                    ChildRoutes.MAILBOX_CARDS,
                    arguments =
                        listOf(
                            navArgument(SendCardViewModel.SEND_CARD_DESIGN_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                            navArgument(SendCardViewModel.SEND_CARD_TO_USER_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                            navArgument(SendCardViewModel.SEND_CARD_TO_NAME_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                            navArgument(SEND_CARD_SAME_PICTURE_KEY) {
                                type = NavType.BoolType
                                defaultValue = false
                            },
                            navArgument(SendCardViewModel.SEND_CARD_SHELF_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                            optionalStringNavArg(AIComposerDrafts.KEY),
                        ),
                    asks = { navController.writesCardInMail() },
                ) {
                    // Launch cut #12 (Christmas cards), with #10 (Mailbox).
                    if (!LaunchFeatures.holidayCards || !LaunchFeatures.mailbox) {
                        return@mailComposable LaunchCutPlaceholder("Christmas cards", navController)
                    }
                    SendCardScreen(
                        onClose = { navController.popBackStack() },
                        // "See it in Sent": the Mailbox under it opens Sent, and the card's page goes on top.
                        onSeeInSent = { id ->
                            navController.popBackStack()
                            // Asked for from a chat, a profile, the menu or Today, the card stood over that: Sent is in Mail.
                            if (navController.currentDestination?.route != PantopusRoute.Mail.path) {
                                navController.openTabRoot(PantopusRoute.Mail)
                            }
                            HolidayCardsRepository.announceShowSent()
                            // A list's "See them in Sent": Sent itself.
                            id?.let { navController.navigate(ChildRoutes.mailboxSentCard(it)) }
                        },
                    )
                }
                mailComposable(
                    navController,
                    route = ChildRoutes.MAILBOX_SENT_CARD,
                    arguments = listOf(navArgument(MAIL_SENT_CARD_ID_KEY) { type = NavType.StringType }),
                ) {
                    // Launch cut #10 (Mailbox): Sent is part of it.
                    if (!LaunchFeatures.mailbox) return@mailComposable LaunchCutPlaceholder("Mailbox", navController)
                    MailSentCardScreen(
                        onBack = { navController.popBackStack() },
                        onSendAgain =
                            { design: String -> navController.navigate(ChildRoutes.mailboxCardsAgain(design)) }
                                .takeIf { LaunchFeatures.holidayCards },
                    )
                }
                mailComposable(
                    navController,
                    route = ChildRoutes.MAILBOX_ITEM_DETAIL,
                    arguments =
                        listOf(
                            navArgument(MAILBOX_ITEM_DETAIL_MAIL_ID_KEY) { type = NavType.StringType },
                            navArgument(ChildRoutes.MAILBOX_NEXT_CARDS_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                        ),
                ) { entry ->
                    if (!LaunchFeatures.mailbox) return@mailComposable LaunchCutPlaceholder("Mailbox", navController)
                    // T6.5b (P20) — generic A17.1 mail detail. P21-P23 will
                    // add package / coupon / booklet / certified variants on
                    // top of the same shared shell.
                    val mailId = entry.arguments?.getString(MAILBOX_ITEM_DETAIL_MAIL_ID_KEY).orEmpty()
                    // Opened from the Mailbox list: the cards waiting after this one (none from a notice or a link).
                    val nextCards =
                        entry.arguments
                            ?.getString(ChildRoutes.MAILBOX_NEXT_CARDS_KEY)
                            ?.split(',')
                            ?.filter { it.isNotBlank() }
                            .orEmpty()
                    MailDetailScreen(
                        onBack = { navController.popBackStack() },
                        onOpenSenderProfile = { userId ->
                            navController.navigate(ChildRoutes.publicProfile(userId))
                        },
                        onOpenSenderBusiness = { businessId ->
                            navController.navigate(ChildRoutes.businessProfile(businessId))
                        },
                        onOpenExtractedTask = { sourceMailId ->
                            // A17.12 — the certified-notice "view task" affordance
                            // opens the mail-derived task keyed by its source mail.
                            navController.navigate(ChildRoutes.mailTask(sourceMailId))
                        },
                        onOpenCeremonialMail = { ceremonialId ->
                            // Replace (not push) so Back returns to the Mailbox,
                            // matching RN's `router.replace`.
                            navController.popBackStack()
                            navController.navigate(ChildRoutes.ceremonialMailOpen(ceremonialId))
                        },
                        onCreateTask = { sourceMailId ->
                            // A17.12 — RN's "Create Task" in the detail MORE row
                            // (`src/app/mailbox/detail.tsx:221-227`).
                            navController.navigate(ChildRoutes.mailTaskList(mailId = sourceMailId))
                        },
                        onOpenUnboxing = { sourceMailId ->
                            navController.navigate(ChildRoutes.unboxing(sourceMailId))
                        },
                        onAskNeighbor =
                            { sourceMailId: String, isPreDelivery: Boolean ->
                                // A17.8 → "Ask a Neighbor" (RN `mailbox/package.tsx:204`).
                                navController.navigate(
                                    ChildRoutes.packageGig(mailId = sourceMailId, isPreDelivery = isPreDelivery),
                                )
                            }.takeIf { PACKAGE_GIG_AVAILABLE },
                        // The Mail tab's letter page: Pay opens the existing invoice screen; a bundle's piece opens its
                        // own page over this one; Verify your home opens the Place verify sheet's doors for that Home.
                        onPay = { invoiceId -> navController.navigate(ChildRoutes.invoiceDetail(invoiceId)) },
                        onOpenPiece = { pieceId -> navController.navigate(ChildRoutes.mailboxItemDetail(pieceId)) },
                        onStartVerify = { homeId, method -> navController.openPlaceVerify(method, homeId) },
                        onOpenVerificationStatus = { homeId -> navController.navigate(ChildRoutes.waitingRoom(homeId)) },
                        // "Open the next card": this card's page gives way to the next one's (Back still goes to the Mailbox).
                        nextCards = nextCards,
                        onOpenNextCard = { id, rest ->
                            navController.popBackStack()
                            navController.navigate(ChildRoutes.mailboxItemDetail(id, rest))
                        },
                        // A card's "Send Hazel a card": the send flow over the card, at Pick a card; Back returns to it.
                        onSendCard =
                            if (LaunchFeatures.holidayCards) {
                                { userId, name -> navController.navigate(ChildRoutes.mailboxCardsTo(userId, name)) }
                            } else {
                                null
                            },
                        // "Send a thank-you card" (cards-next Wave 5): the same, on the thank-you shelf.
                        onSendThankYou =
                            if (LaunchFeatures.holidayCards) {
                                { userId, name -> navController.navigate(ChildRoutes.mailboxCardsTo(userId, name, THANK_YOU_SHELF)) }
                            } else {
                                null
                            },
                    )
                }
                composable(
                    route = ChildRoutes.PUBLIC_PROFILE,
                    arguments =
                        listOf(
                            navArgument(PUBLIC_PROFILE_USER_ID_KEY) { type = NavType.StringType },
                            navArgument(PUBLIC_PROFILE_TAB_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                        ),
                ) { profileEntry ->
                    val youViewModel: YouViewModel = hiltViewModel()
                    PublicProfileScreen(
                        onBack = { navController.popBackStack() },
                        onOpenHandshake = { handle, tierRank ->
                            navController.navigate(ChildRoutes.privacyHandshake(handle, tierRank))
                        },
                        // A door ("Hire Maria for …") or a card's write back: the person thread, the words unsent.
                        onOpenConversation = openConversation@{ userId, name, draft ->
                            if (navController.currentBackStackEntry?.id != profileEntry.id) return@openConversation
                            val route =
                                ChildRoutes.chatConversationFromPicker(
                                    userId = userId,
                                    displayName = name.orEmpty(),
                                    initials = initialsFromName(name.orEmpty()),
                                    verified = false,
                                    locality = null,
                                )
                            navController.navigate(ChildRoutes.withDraft(route, draft))
                        },
                        onOpenMessages = openMessages@{ profile ->
                            if (navController.currentBackStackEntry?.id != profileEntry.id) return@openMessages
                            // Verified residency is the fact behind "Verified neighbor";
                            // `profile.verified` is the account flag sign-in sets.
                            val previous = navController.previousBackStackEntry
                            if (previous?.destination?.route == ChildRoutes.CHAT_CONVERSATION &&
                                previous.arguments?.getString(ChildRoutes.CHAT_KIND_KEY) == "person" &&
                                previous.arguments?.getString(ChildRoutes.CHAT_ID_KEY) == profile.id
                            ) {
                                // Return to the existing conversation and its unsent draft.
                                navController.popBackStack()
                            } else {
                                val chatRoute =
                                    ChildRoutes.chatConversationFromPicker(
                                        userId = profile.id,
                                        displayName = profile.displayName,
                                        initials = initialsFromName(profile.displayName),
                                        verified = profile.residency?.get("verified") == true,
                                        locality = profile.locality,
                                    )
                                navController.navigate(
                                    ChildRoutes.withAvatar(chatRoute, profile.profilePictureUrl ?: profile.avatarUrl),
                                )
                            }
                        },
                        // Gigs tab rows open gig detail; review cards open the
                        // reviewer's own public profile.
                        onOpenGig = { gigId -> navController.navigate(ChildRoutes.gigDetail(gigId)) },
                        onOpenPlan = { planId -> navController.navigate(PlansRoutes.plan(planId)) },
                        onOpenSupportTrain = { trainId -> navController.navigate(ChildRoutes.supportTrainDetail(trainId)) },
                        onOpenProfile = { reviewerId ->
                            navController.navigate(ChildRoutes.publicProfile(reviewerId))
                        },
                        // A business's name in its chat, say: Back from its page goes to where the name was tapped.
                        onOpenBusiness = openBusiness@{ businessId ->
                            if (navController.currentBackStackEntry?.id != profileEntry.id) return@openBusiness
                            navController.leaveFor(ChildRoutes.businessProfile(businessId), leaving = profileEntry.destination.id)
                        },
                        // A Posts tab card opens the post's page, as in Pulse.
                        onOpenPost = openPost@{ postId ->
                            if (navController.currentBackStackEntry?.id != profileEntry.id) return@openPost
                            navController.navigate(ChildRoutes.pulsePost(postId))
                        },
                        // "Send a card" beside Message: the card flow on the Mail tab with them chosen, the preset
                        // "Send Hazel a card" uses.
                        onSendCard =
                            sendCardTo?.let { send ->
                                sendCard@{ userId, name ->
                                    if (navController.currentBackStackEntry?.id != profileEntry.id) return@sendCard
                                    send(userId, name)
                                }
                            },
                        // Your own profile offers Edit profile where others see Connect and Message.
                        onEditProfile = editProfile@{
                            if (navController.currentBackStackEntry?.id != profileEntry.id) return@editProfile
                            navController.navigate(ChildRoutes.EDIT_PROFILE)
                        },
                        // Opened on your own name: the owner page, pushed with Back (☰ → Your profile is the cover).
                        ownerNavigation =
                            OwnerNavigation(
                                onSeeAllPosts = { navController.navigate(ChildRoutes.MY_POSTS) },
                                onOpenConnections = { navController.navigate(ChildRoutes.CONNECTIONS) },
                                onOpenSupportTrains = { navController.navigate(ChildRoutes.SUPPORT_TRAINS) },
                                onOpenSavedPlaces = { navController.navigate(ChildRoutes.SAVED_PLACES) },
                                onOpenSettings = { navController.navigate(ChildRoutes.MENU) },
                                onOpenCitySetting = { navController.navigate(ChildRoutes.EDIT_PROFILE_CITY) },
                                onOpenHelp = { navController.navigate(ChildRoutes.SETTINGS_HELP) },
                                onLogOut = { youViewModel.signOut() },
                            ),
                        onQuotePost = { postId -> navController.navigate(ChildRoutes.quotePost(postId)) },
                        onOpenSavedPosts = { navController.navigate(ChildRoutes.saved("posts")) },
                    )
                }
                composable(
                    route = ChildRoutes.BUSINESS_PROFILE,
                    arguments =
                        listOf(
                            navArgument(BUSINESS_PROFILE_BUSINESS_ID_KEY) { type = NavType.StringType },
                            navArgument(BUSINESS_PROFILE_REVIEW_KEY) {
                                type = NavType.BoolType
                                defaultValue = false
                            },
                            navArgument(BUSINESS_PROFILE_SOURCE_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                            optionalStringNavArg(BUSINESS_PROFILE_ITEM_KEY),
                            navArgument(BUSINESS_PROFILE_MARK_KEY) {
                                type = NavType.BoolType
                                defaultValue = false
                            },
                            navArgument(BUSINESS_PROFILE_BAG_KEY) {
                                type = NavType.BoolType
                                defaultValue = false
                            },
                            optionalStringNavArg(BUSINESS_PROFILE_OFFER_KEY),
                            optionalStringNavArg(BUSINESS_PROFILE_PREFILL_KEY),
                            optionalStringNavArg(BUSINESS_PROFILE_PICKUP_KEY),
                            optionalStringNavArg(BUSINESS_PROFILE_PLACE_KEY),
                            optionalStringNavArg(BUSINESS_PROFILE_SEEN_KEY),
                        ),
                ) { backStackEntry ->
                    val uriHandler = androidx.compose.ui.platform.LocalUriHandler.current
                    val businessId = backStackEntry.arguments?.getString(BUSINESS_PROFILE_BUSINESS_ID_KEY) ?: ""
                    BusinessProfileScreen(
                        onBack = { navController.popBackStack() },
                        onOpenMessages = { chat -> navController.navigate(ChildRoutes.businessChat(chat)) },
                        onShare = { text -> appContext.shareText(text, "Share business") },
                        onOpenWebsite = { uri -> runCatching { uriHandler.openUri(uri) } },
                        onPay = { username -> navController.navigate(PayRoutes.counter(username)) },
                        onOpenPlan = { planId -> navController.navigate(PlansRoutes.plan(planId, via = PlansRoutes.VIA_BUSINESS_PAGE)) },
                        onBookService = { navController.navigate(SchedulingRoutes.publicBooking(it.pageSlug, service = it.eventTypeSlug)) },
                        onBookTimes = { pageSlug -> navController.navigate(SchedulingRoutes.publicBooking(pageSlug)) },
                        openReview = backStackEntry.arguments?.getBoolean(BUSINESS_PROFILE_REVIEW_KEY) == true,
                        opening =
                            StorefrontOpening(
                                itemId = backStackEntry.arguments?.getString(BUSINESS_PROFILE_ITEM_KEY),
                                marksItem = backStackEntry.arguments?.getBoolean(BUSINESS_PROFILE_MARK_KEY) == true,
                                searchPlaceId =
                                    backStackEntry.arguments?.getString(BUSINESS_PROFILE_PLACE_KEY)?.takeIf {
                                        val source = backStackEntry.arguments?.getString(BUSINESS_PROFILE_SOURCE_KEY)
                                        source == BusinessBeaconSource.GlobalSearch.key
                                    },
                                bag = backStackEntry.arguments?.getBoolean(BUSINESS_PROFILE_BAG_KEY) == true,
                                offerDeliveryId = backStackEntry.arguments?.getString(BUSINESS_PROFILE_OFFER_KEY),
                                prefill = backStackEntry.arguments?.getString(BUSINESS_PROFILE_PREFILL_KEY),
                                pickupAt = backStackEntry.arguments?.getString(BUSINESS_PROFILE_PICKUP_KEY),
                                suggested =
                                    SuggestedOrder(
                                        placeId = backStackEntry.arguments?.getString(BUSINESS_PROFILE_PLACE_KEY),
                                        seenCents = backStackEntry.arguments?.getString(BUSINESS_PROFILE_SEEN_KEY)?.toIntOrNull(),
                                    ).takeIf {
                                        backStackEntry.arguments?.getString(BUSINESS_PROFILE_SOURCE_KEY) == DeepLinkRouter.SUGGESTED
                                    },
                            ),
                        onOpenOrder = { navController.navigate(ChildRoutes.orderTracker(it)) },
                        onOpenTable = { navController.navigate(TablePages.table(it)) },
                        onVerifyHome = { navController.navigate(ChildRoutes.MY_HOMES) },
                        onOpenCrewDay = { code -> navController.navigate(CrewDayRoutes.invitation(code)) },
                        askForCrewDay = { id, name -> navController.navigate(CrewDayRoutes.ask(id, name)) },
                        onEdit = { navController.navigate(ChildRoutes.editBusinessPage(businessId)) },
                    )
                }
                composable(
                    route = ChildRoutes.EDIT_BUSINESS_PAGE,
                    arguments = listOf(navArgument(EDIT_BUSINESS_PAGE_BUSINESS_ID_KEY) { type = NavType.StringType }),
                ) { backStackEntry ->
                    val businessId = backStackEntry.arguments?.getString(EDIT_BUSINESS_PAGE_BUSINESS_ID_KEY).orEmpty()
                    EditBusinessPageScreen(
                        onBack = { navController.popBackStack() },
                        onPreview = { navController.navigate(ChildRoutes.businessProfile(businessId)) },
                        onOpenPayments = { navController.navigate(ChildRoutes.businessPaymentsOwner(businessId)) },
                        onBusinessClosed = {
                            if (!navController.popBackStack(ChildRoutes.MY_BUSINESSES, false)) {
                                if (!navController.popBackStack(ChildRoutes.businessOwner(businessId), true)) {
                                    navController.popBackStack()
                                }
                                navController.navigate(ChildRoutes.MY_BUSINESSES) { launchSingleTop = true }
                            }
                        },
                    )
                }
                // C4 — public profile opened on a named custom page
                // (`pantopus://b/:username/:slug`).
                composable(
                    route = ChildRoutes.BUSINESS_PROFILE_PAGE,
                    arguments =
                        listOf(
                            navArgument(BUSINESS_PROFILE_BUSINESS_ID_KEY) { type = NavType.StringType },
                            navArgument(BUSINESS_PROFILE_PAGE_SLUG_KEY) { type = NavType.StringType },
                        ),
                ) { backStackEntry ->
                    val uriHandler = androidx.compose.ui.platform.LocalUriHandler.current
                    val businessId = backStackEntry.arguments?.getString(BUSINESS_PROFILE_BUSINESS_ID_KEY) ?: ""
                    BusinessProfileScreen(
                        onBack = { navController.popBackStack() },
                        onOpenMessages = { chat -> navController.navigate(ChildRoutes.businessChat(chat)) },
                        onShare = { text -> appContext.shareText(text, "Share business") },
                        onOpenWebsite = { uri -> runCatching { uriHandler.openUri(uri) } },
                        onPay = { username -> navController.navigate(PayRoutes.counter(username)) },
                        onOpenPlan = { planId -> navController.navigate(PlansRoutes.plan(planId, via = PlansRoutes.VIA_BUSINESS_PAGE)) },
                        onBookService = { navController.navigate(SchedulingRoutes.publicBooking(it.pageSlug, service = it.eventTypeSlug)) },
                        onBookTimes = { pageSlug -> navController.navigate(SchedulingRoutes.publicBooking(pageSlug)) },
                        onOpenOrder = { navController.navigate(ChildRoutes.orderTracker(it)) },
                        onOpenTable = { navController.navigate(TablePages.table(it)) },
                        onVerifyHome = { navController.navigate(ChildRoutes.MY_HOMES) },
                        onOpenCrewDay = { code -> navController.navigate(CrewDayRoutes.invitation(code)) },
                        askForCrewDay = { id, name -> navController.navigate(CrewDayRoutes.ask(id, name)) },
                        onEdit = { navController.navigate(ChildRoutes.editBusinessPage(businessId)) },
                    )
                }
                // C4 — custom Pages CMS index.
                composable(
                    route = ChildRoutes.BUSINESS_PAGES,
                    arguments = listOf(navArgument(BUSINESS_PAGES_BUSINESS_ID_KEY) { type = NavType.StringType }),
                ) { backStackEntry ->
                    val businessId = backStackEntry.arguments?.getString(BUSINESS_PAGES_BUSINESS_ID_KEY) ?: ""
                    BusinessPagesScreen(
                        onBack = { navController.popBackStack() },
                        onOpenPage = { row ->
                            navController.navigate(
                                ChildRoutes.businessPageBlocks(
                                    businessId = businessId,
                                    pageId = row.id,
                                    pageTitle = row.title,
                                ),
                            )
                        },
                    )
                }
                // C4 — block builder for one custom page.
                composable(
                    route = ChildRoutes.BUSINESS_PAGE_BLOCKS,
                    arguments =
                        listOf(
                            navArgument(PAGE_BLOCKS_BUSINESS_ID_KEY) { type = NavType.StringType },
                            navArgument(PAGE_BLOCKS_PAGE_ID_KEY) { type = NavType.StringType },
                            navArgument(PAGE_BLOCKS_PAGE_TITLE_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                        ),
                ) {
                    BusinessPageBlocksScreen(onBack = { navController.popBackStack() })
                }
                composable(
                    route = ChildRoutes.AROUND_STORY,
                    arguments = listOf(navArgument(STORY_READER_KEY) { type = NavType.StringType }),
                ) { entry ->
                    // Unfolding a foldable (or widening the window) while reading pushed: the same story moves to the right
                    // of Today's 2-pane split. The window decides, by the same rule as Today's own split, and only when Today
                    // is right underneath with an edition to show beside it; otherwise (from a chat) the story stays open here.
                    var showing by rememberSaveable { mutableStateOf<String?>(null) }
                    val overToday =
                        rememberSaveable { navController.previousBackStackEntry?.destination?.route == PantopusRoute.Today.path }
                    val todayEntry =
                        remember(entry) {
                            if (overToday) runCatching { navController.getBackStackEntry(PantopusRoute.Today.path) }.getOrNull() else null
                        }
                    val today: TodayTabViewModel? = todayEntry?.let { hiltViewModel(it) }
                    val todayAround = today?.around?.collectAsStateWithLifecycle()?.value
                    val editionBeside = todayAround.showsSwitch && todayAround?.magazine != null
                    val wide = windowFitsStorySplit()
                    LaunchedEffect(wide, showing, today, editionBeside) {
                        val id = showing ?: return@LaunchedEffect
                        val underneath = today ?: return@LaunchedEffect
                        // Only while this reader is on top (not a page opened over it).
                        if (wide && editionBeside && navController.currentBackStackEntry == entry) {
                            underneath.handOverStory(id)
                            navController.popBackStack()
                        }
                    }
                    StoryReaderScreen(
                        onBack = { navController.popBackStack() },
                        onQuotePost = { postId -> navController.navigate(ChildRoutes.quotePost(postId)) },
                        onShowing = { showing = it },
                        overEdition = overToday,
                    )
                }
                composable(
                    route = ChildRoutes.PULSE_POST,
                    arguments =
                        listOf(
                            navArgument(PULSE_POST_DETAIL_ID_KEY) { type = NavType.StringType },
                            // Opened to reply (Today's Around you): the reply box takes the keyboard.
                            navArgument(PULSE_POST_REPLY_KEY) {
                                type = NavType.BoolType
                                defaultValue = false
                            },
                        ),
                ) { entry ->
                    val postId = requireNotNull(entry.arguments?.getString(PULSE_POST_DETAIL_ID_KEY))
                    val arrival = DeepLinkRouter.Destination.Post(postId)
                    DisposableEffect(postId) {
                        onDispose { DeepLinkRouter.completeArrival(arrival) }
                    }
                    PulsePostDetailScreen(
                        onBack = { navController.popBackStack() },
                        focusReply = entry.arguments?.getBoolean(PULSE_POST_REPLY_KEY) == true,
                        newNames = pulseReinvented,
                        onContentLoaded = { DeepLinkRouter.completeArrival(arrival) },
                        onOpenProfile = { userId ->
                            navController.navigate(ChildRoutes.publicProfile(userId))
                        },
                        onEdit = { postId ->
                            navController.navigate(ChildRoutes.editPost(postId))
                        },
                        onOpenBusiness = { business ->
                            // A "Nearby Providers" row (username) or a business author (id) → `/business/:key`.
                            navController.navigate(ChildRoutes.businessProfile(business))
                        },
                        onOpenBusinessFromReply = { business ->
                            navController.navigate(ChildRoutes.businessProfile(business, source = BusinessBeaconSource.PulseReply.key))
                        },
                        businessActions = businessActions,
                        onAsk = { context -> navController.navigate(ChildRoutes.askPantopus(context)) },
                        plansOn = plansFlags.plans,
                        onOpenPost = { quotedId -> navController.navigate(ChildRoutes.pulsePost(quotedId)) },
                        onQuotePost = { quotedId -> navController.navigate(ChildRoutes.quotePost(quotedId)) },
                        onOpenSavedPosts = { navController.navigate(ChildRoutes.saved("posts")) },
                    )
                }
                composable(
                    route = ChildRoutes.INVITE_OWNER,
                    arguments =
                        listOf(
                            navArgument(INVITE_OWNER_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument(INVITE_OWNER_CURRENT_EMAIL_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                        ),
                ) {
                    InviteOwnerFormScreen(onClose = { navController.popBackStack() })
                }
                mailComposable(
                    navController,
                    route = ChildRoutes.DISAMBIGUATE_MAIL,
                    arguments = listOf(navArgument(DISAMBIGUATE_MAIL_ID_KEY) { type = NavType.StringType }),
                ) {
                    if (!LaunchFeatures.mailbox) return@mailComposable LaunchCutPlaceholder("Mailbox", navController)
                    DisambiguateMailFormScreen(onClose = { navController.popBackStack() })
                }
                mailComposable(navController, ChildRoutes.MAIL_ROUTING_QUEUE) {
                    if (!LaunchFeatures.mailbox) return@mailComposable LaunchCutPlaceholder("Mailbox", navController)
                    MailRoutingQueueScreen(onClose = { navController.popBackStack() })
                }
                mailComposable(navController, ChildRoutes.MAILBOX_VAULT) {
                    if (!LaunchFeatures.mailbox) return@mailComposable LaunchCutPlaceholder("Mailbox", navController)
                    // T6.5e (P19.5) — Mailbox Vault list-of-rows surface.
                    VaultListScreen(
                        onOpenItem = { mailId ->
                            navController.navigate(ChildRoutes.mailboxItemDetail(mailId))
                        },
                        onAddTapped = {
                            // FAB shortcut — drop the user back to the inbox
                            // where mail items expose the kebab
                            // "Save to vault" action.
                            navController.openTabRoot(PantopusRoute.Mail)
                        },
                        onOpenMailbox = { navController.openTabRoot(PantopusRoute.Mail) },
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.CHAT_CONVERSATION,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.CHAT_KIND_KEY) { type = NavType.StringType },
                            navArgument(ChildRoutes.CHAT_ID_KEY) { type = NavType.StringType },
                            navArgument(ChildRoutes.CHAT_NAME_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.CHAT_INITIALS_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.CHAT_AVATAR_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.CHAT_VERIFIED_KEY) {
                                type = NavType.StringType
                                defaultValue = "false"
                            },
                            navArgument(ChildRoutes.CHAT_IDENTITY_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.CHAT_LOCALITY_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.CHAT_ONLINE_KEY) {
                                type = NavType.StringType
                                defaultValue = "false"
                            },
                            navArgument(ChildRoutes.CHAT_TIER_NAME_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.CHAT_TIER_RANK_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.CHAT_SCROLL_TO_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.CHAT_TOPIC_TYPE_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.CHAT_TOPIC_REF_ID_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.CHAT_TOPIC_TITLE_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.CHAT_GIG_ID_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.CHAT_ARRIVAL_ROOM_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.CHAT_BUSINESS_ID_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.CHAT_AI_CONTEXT_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.CHAT_AI_NUDGE_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.CHAT_AI_CONVERSATION_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.CHAT_AI_OPENING_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.CHAT_SHARE_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.CHAT_DRAFT_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.CHAT_MONEY_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                        ),
                ) { entry ->
                    val args = entry.arguments ?: return@composable
                    val kind = args.getString(ChildRoutes.CHAT_KIND_KEY).orEmpty()
                    val id = args.getString(ChildRoutes.CHAT_ID_KEY).orEmpty()
                    val name = args.getString(ChildRoutes.CHAT_NAME_KEY).orEmpty()
                    val initials = args.getString(ChildRoutes.CHAT_INITIALS_KEY).orEmpty()
                    val avatarUrl = args.getString(ChildRoutes.CHAT_AVATAR_KEY)?.takeIf { it.isNotBlank() }
                    val verified = args.getString(ChildRoutes.CHAT_VERIFIED_KEY) == "true"
                    val locality = args.getString(ChildRoutes.CHAT_LOCALITY_KEY).orEmpty().takeIf { it.isNotEmpty() }
                    val online = args.getString(ChildRoutes.CHAT_ONLINE_KEY) == "true"
                    val tierName = args.getString(ChildRoutes.CHAT_TIER_NAME_KEY).orEmpty().ifEmpty { "Free" }
                    val tierRank = args.getString(ChildRoutes.CHAT_TIER_RANK_KEY).orEmpty().toIntOrNull() ?: 1
                    val scrollTo = args.getString(ChildRoutes.CHAT_SCROLL_TO_KEY).orEmpty().takeIf { it.isNotEmpty() }
                    val topicType = args.getString(ChildRoutes.CHAT_TOPIC_TYPE_KEY).orEmpty().takeIf { it.isNotEmpty() }
                    val topicRefId = args.getString(ChildRoutes.CHAT_TOPIC_REF_ID_KEY).orEmpty().takeIf { it.isNotEmpty() }
                    val topicTitle = args.getString(ChildRoutes.CHAT_TOPIC_TITLE_KEY).orEmpty().takeIf { it.isNotEmpty() }
                    val gigId = args.getString(ChildRoutes.CHAT_GIG_ID_KEY).orEmpty().takeIf { it.isNotEmpty() }
                    val arrivalRoomId = args.getString(ChildRoutes.CHAT_ARRIVAL_ROOM_KEY).orEmpty().takeIf { it.isNotEmpty() }
                    val asBusinessUserId = args.getString(ChildRoutes.CHAT_BUSINESS_ID_KEY)?.takeIf { it.isNotBlank() }
                    val initialTopic =
                        if (topicType != null && topicTitle != null) {
                            ChatInitialTopic(topicType = topicType, topicRefId = topicRefId, title = topicTitle)
                        } else {
                            null
                        }
                    val mode: ChatThreadMode =
                        when (kind) {
                            "ai" -> ChatThreadMode.Ai
                            "room" -> ChatThreadMode.Room(id, asBusinessUserId)
                            "creator" -> ChatThreadMode.Person(otherUserId = id)
                            else -> ChatThreadMode.Person(otherUserId = id)
                        }
                    val counterparty: ChatCounterparty =
                        when (kind) {
                            "ai" -> ChatCounterparty.Ai(displayName = name)
                            "room" -> ChatCounterparty.Group(displayName = name, memberCount = null)
                            "creator" ->
                                ChatCounterparty.Person(
                                    displayName = name,
                                    initials = initials,
                                    locality = locality,
                                    verified = verified,
                                    online = online,
                                    avatarUrl = avatarUrl,
                                )
                            else ->
                                ChatCounterparty.Person(
                                    displayName = name,
                                    initials = initials,
                                    locality = locality,
                                    verified = verified,
                                    online = online,
                                    avatarUrl = avatarUrl,
                                    isBusiness = args.getString(ChildRoutes.CHAT_IDENTITY_KEY) == "business",
                                )
                        }
                    val conversationMode: ChatConversationMode =
                        when (kind) {
                            "ai" -> ChatConversationMode.AiAssistant
                            "creator" -> ChatConversationMode.CreatorThread
                            else -> ChatConversationMode.Dm
                        }
                    val creatorContext =
                        if (conversationMode == ChatConversationMode.CreatorThread) {
                            ChatCreatorThreadContext.defaults(fanTierName = tierName, fanTierRank = tierRank)
                        } else {
                            null
                        }
                    ChatConversationHost(
                        mode = mode,
                        counterparty = counterparty,
                        chrome =
                            ChatConversationChrome(
                                mode = conversationMode,
                                creatorThread =
                                    creatorContext?.let {
                                        ChatCreatorThreadChrome(
                                            context = it,
                                            onOpenAudienceProfile = { navController.navigate(ChildRoutes.AUDIENCE_PROFILE) },
                                        )
                                    },
                            ),
                        onBack = { navController.popBackStack() },
                        scrollToMessageId = scrollTo,
                        initialTopic = initialTopic,
                        gigId = gigId,
                        onUseAIDraft = { draft ->
                            // A Moment, a letter and a card are the person's own: Business Mode closes first, as for a personal link.
                            if (draft.opens != null) bizLinks.leave?.invoke()
                            navController.openAIDraft(draft, if (pulseReinvented) PantopusRoute.momentsOffTab else PantopusRoute.Moments)
                        },
                        momentsOn = momentsOn,
                        // A saved pickup-days card opens Today, where the days now show.
                        onOpenToday = { navController.navigateToRootTab(PantopusRoute.Today) },
                        onOpenGig = { gigId -> navController.navigate(ChildRoutes.gigDetail(gigId)) },
                        onOpenListing = { listingId -> navController.navigate(ChildRoutes.listingDetail(listingId)) },
                        arrivalRoomId = arrivalRoomId,
                        onOpenProfile = { userId -> navController.navigate(ChildRoutes.publicProfile(userId)) },
                        onOpenPlan = { planId -> navController.navigate(PlansRoutes.plan(planId)) },
                        aiContext = if (kind == "ai") AIScreenContext.decode(args.getString(ChildRoutes.CHAT_AI_CONTEXT_KEY)) else null,
                        aiNudgeId = args.getString(ChildRoutes.CHAT_AI_NUDGE_KEY)?.takeIf { kind == "ai" && it.isNotBlank() },
                        aiConversationId = args.getString(ChildRoutes.CHAT_AI_CONVERSATION_KEY)?.takeIf { kind == "ai" && it.isNotBlank() },
                        aiOpening = args.getString(ChildRoutes.CHAT_AI_OPENING_KEY)?.takeIf { kind == "ai" && it.isNotBlank() },
                        sharedFile = skyShareFile(appContext, args.getString(ChildRoutes.CHAT_SHARE_KEY)).takeIf { kind != "ai" },
                        draftText = args.getString(ChildRoutes.CHAT_DRAFT_KEY)?.takeIf { kind != "ai" && it.isNotBlank() },
                        // Pay & Wallet's Pay or Request: one-to-one chats with a person only.
                        openMoney =
                            when (args.getString(ChildRoutes.CHAT_MONEY_KEY).takeIf { kind == "person" }) {
                                "pay" -> PersonMoneyMode.Pay
                                "request" -> PersonMoneyMode.Request
                                else -> null
                            },
                        // One-to-one chats with a person only: not a room (group, plan, home), a business chat or the assistant.
                        onSendCard = sendCardTo.takeIf { kind == "person" && args.getString(ChildRoutes.CHAT_IDENTITY_KEY) != "business" },
                        onOpenBusinessPayouts = { businessId -> navController.navigate(ChildRoutes.businessPaymentsOwner(businessId)) },
                        onOpenInvoice = { invoiceId -> navController.navigate(ChildRoutes.invoiceDetail(invoiceId)) },
                        onOpenPersonalPayouts = { navController.navigate(ChildRoutes.SETTINGS_PAYMENTS) },
                    )
                }
                composable(ChildRoutes.CHAT_SEARCH) {
                    ChatSearchScreen(
                        onOpenResult = { result ->
                            navController.navigate(ChildRoutes.withAvatar(ChildRoutes.chatSearchConversation(result), result.avatarUrl))
                        },
                        onCancel = { navController.popBackStack() },
                    )
                }
                composable(ChildRoutes.NEW_MESSAGE) {
                    NewMessageScreen(
                        onCancel = { navController.popBackStack() },
                        onSelect = { destination ->
                            // Pop the picker first so back from the
                            // conversation returns to the chat list, not
                            // the picker (mirrors iOS InboxTabRoot).
                            navController.popBackStack()
                            navController.navigate(
                                ChildRoutes.withAvatar(
                                    ChildRoutes.chatConversationFromPicker(
                                        userId = destination.userId,
                                        displayName = destination.displayName,
                                        initials = destination.initials,
                                        verified = destination.verified,
                                        locality = destination.locality,
                                    ),
                                    destination.avatarUrl,
                                ),
                            )
                        },
                        onInvite = { inviteShare.share(appContext, InviteLinks.INVITE_MESSAGE, "Invite to Pantopus") },
                        invitesBusinesses = true,
                        onNewGroup = { navController.navigate(ChildRoutes.NEW_GROUP) },
                    )
                }
                composable(ChildRoutes.NEW_GROUP) {
                    NewGroupScreen(
                        onCancel = { navController.popBackStack() },
                        onInvite = { inviteShare.share(appContext, InviteLinks.INVITE_MESSAGE, "Invite to Pantopus") },
                        onStarted = { roomId, name ->
                            // The group takes both pages' place: Back from it returns to Messages.
                            navController.popBackStack(ChildRoutes.NEW_MESSAGE, inclusive = true)
                            navController.navigate(
                                ChildRoutes.chatConversationRoom(
                                    roomId = roomId,
                                    displayName = name,
                                    initials = initialsOf(name),
                                    verified = false,
                                ),
                            )
                        },
                    )
                }
                // Pay & Wallet's Pay or Request (nav simplification spec 2.3): pick the person, then their chat with the
                // money sheet open; Back from the chat returns to Pay & Wallet.
                composable(
                    route = ChildRoutes.NEW_MESSAGE_MONEY,
                    arguments = listOf(optionalStringNavArg(ChildRoutes.NEW_MESSAGE_MONEY_KEY)),
                ) { entry ->
                    val money = entry.arguments?.getString(ChildRoutes.NEW_MESSAGE_MONEY_KEY).orEmpty()
                    NewMessageScreen(
                        onCancel = { navController.popBackStack() },
                        onSelect = { destination ->
                            navController.popBackStack()
                            val chat =
                                ChildRoutes.chatConversationFromPicker(
                                    userId = destination.userId,
                                    displayName = destination.displayName,
                                    initials = destination.initials,
                                    verified = destination.verified,
                                    locality = destination.locality,
                                )
                            val withMoney = "$chat&${ChildRoutes.CHAT_MONEY_KEY}=$money"
                            navController.navigate(ChildRoutes.withAvatar(withMoney, destination.avatarUrl))
                        },
                        onInvite = { inviteShare.share(appContext, InviteLinks.INVITE_MESSAGE, "Invite to Pantopus") },
                        invitesBusinesses = true,
                    )
                }
                composable(
                    route = ChildRoutes.NEW_MESSAGE_SHARE,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.NEW_MESSAGE_SHARE_FILE_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                        ),
                ) { entry ->
                    val file = entry.arguments?.getString(ChildRoutes.NEW_MESSAGE_SHARE_FILE_KEY).orEmpty()
                    NewMessageScreen(
                        onCancel = { navController.popBackStack() },
                        onSelect = { destination ->
                            // The chat replaces the picker, so Back from it returns to Today.
                            navController.popBackStack()
                            val chat =
                                destination.roomId?.let { roomId ->
                                    ChildRoutes.chatConversationRoom(
                                        roomId = roomId,
                                        displayName = destination.displayName,
                                        initials = destination.initials,
                                        verified = false,
                                    )
                                } ?: ChildRoutes.withAvatar(
                                    ChildRoutes.chatConversationFromPicker(
                                        userId = destination.userId,
                                        displayName = destination.displayName,
                                        initials = destination.initials,
                                        verified = destination.verified,
                                        locality = destination.locality,
                                    ),
                                    destination.avatarUrl,
                                )
                            navController.navigate(ChildRoutes.withShare(chat, file))
                        },
                        onInvite = { inviteShare.share(appContext, InviteLinks.INVITE_MESSAGE, "Invite to Pantopus") },
                        title = "Send in a chat",
                        withGroups = true,
                    )
                }
                composable(
                    route = ChildRoutes.SHARE_IN_PLANS,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.NEW_MESSAGE_SHARE_FILE_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                        ),
                ) { entry ->
                    val file = entry.arguments?.getString(ChildRoutes.NEW_MESSAGE_SHARE_FILE_KEY).orEmpty()
                    ShareInPlansScreen(
                        onCancel = { navController.popBackStack() },
                        onPick = { roomId, title ->
                            // The plan's chat replaces the list, so Back from it returns to where the share landed.
                            navController.popBackStack()
                            val chat = ChildRoutes.chatConversationRoom(roomId, title, title.trim().take(1).uppercase(), verified = false)
                            navController.navigate(ChildRoutes.withShare(chat, file))
                        },
                    )
                }
                composable(ChildRoutes.PULSE_FEED) {
                    FeedScreen(
                        onOpenPost = { postId -> navController.navigate(ChildRoutes.pulsePost(postId)) },
                        onOpenAuthor = { link -> navController.navigate(ChildRoutes.pulseAuthor(link)) },
                        onCompose = { intent -> navController.navigate(ChildRoutes.composePost(intent.key)) },
                        onBack = { navController.popBackStack() },
                        onComposeStarter = { starter ->
                            navController.navigate(
                                ChildRoutes.composePost(PulseIntent.Ask.key, starter.placeholder),
                            )
                        },
                        onOpenSavedPosts = { navController.navigate(ChildRoutes.saved("posts")) },
                        onQuotePost = { postId -> navController.navigate(ChildRoutes.quotePost(postId)) },
                    )
                }
                composable(ChildRoutes.BEACONS_FEED) {
                    // Launch cut #1 (Beacon): hidden for the first launch.
                    if (!LaunchFeatures.beacon) return@composable LaunchCutPlaceholder("Beacon updates", navController)
                    BeaconsFeedScreen(
                        onOpenPost = { postId -> navController.navigate(ChildRoutes.pulsePost(postId)) },
                        onCompose = { intent -> navController.navigate(ChildRoutes.composePost(intent.key)) },
                        onFollowing = { navController.navigate(ChildRoutes.FOLLOWING) },
                        onDiscover = { navController.navigate(ChildRoutes.BEACON_SEARCH) },
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(ChildRoutes.FOLLOWING) {
                    // Launch cut #1 (Beacon): hidden for the first launch.
                    if (!LaunchFeatures.beacon) return@composable LaunchCutPlaceholder("Following", navController)
                    FollowingScreen(
                        onBack = { navController.popBackStack() },
                        onDiscover = { navController.navigate(ChildRoutes.BEACON_SEARCH) },
                        onOpenPersona = { handle -> navController.navigate(ChildRoutes.beaconProfile(handle)) },
                        onOpenPost = { postId -> navController.navigate(ChildRoutes.pulsePost(postId)) },
                    )
                }
                composable(ItemSearchRoute.ROUTE, arguments = ItemSearchRoute.arguments) { entry ->
                    if (!LaunchFeatures.marketplace) return@composable LaunchCutPlaceholder("Marketplace", navController)
                    MarketplaceScreen(
                        onOpenListing = { listingId -> navController.navigate(ChildRoutes.listingDetail(listingId)) },
                        onCompose = { navController.navigate(ChildRoutes.COMPOSE_LISTING) },
                        onBack = { navController.popBackStack() },
                        onFindItem = rememberFindItemOpener(navController),
                        onSelling = rememberSellingOpener(navController),
                        opensOn = ItemSearchRoute.search(entry.arguments),
                    )
                }
                composable(ChildRoutes.MARKETPLACE) {
                    // Launch cut #3 (Marketplace): hidden for the first launch.
                    if (!LaunchFeatures.marketplace) return@composable LaunchCutPlaceholder("Marketplace", navController)
                    MarketplaceScreen(
                        onOpenListing = { listingId -> navController.navigate(ChildRoutes.listingDetail(listingId)) },
                        onCompose = { navController.navigate(ChildRoutes.COMPOSE_LISTING) },
                        onBack = { navController.popBackStack() },
                        onFindItem = rememberFindItemOpener(navController),
                        onSelling = rememberSellingOpener(navController),
                    )
                }
                composable(
                    route = ChildRoutes.LISTING_DETAIL,
                    arguments = listOf(navArgument(ChildRoutes.LISTING_DETAIL_ID_KEY) { type = NavType.StringType }),
                ) {
                    // Launch cut #3 (Marketplace): hidden for the first launch.
                    if (!LaunchFeatures.marketplace) return@composable LaunchCutPlaceholder("Marketplace", navController)
                    ListingDetailScreen(
                        onBack = { navController.popBackStack() },
                        onOpenMessages = { listing ->
                            listing.userId?.let { sellerId ->
                                // The chat is with the seller; the listing is its topic.
                                val title = listing.title ?: "Listing"
                                val name = listing.creator?.resolvedDisplayName() ?: title
                                navController.navigate(
                                    ChildRoutes.chatConversationFromPicker(
                                        userId = sellerId,
                                        displayName = name,
                                        initials = initialsFromName(name),
                                        verified = listing.creator?.resolvedVerified() == true,
                                        locality = listing.locationName,
                                        topicType = "listing",
                                        topicRefId = listing.id,
                                        topicTitle = title,
                                    ),
                                )
                            }
                        },
                        onOpenInbox = { navController.navigateToRootTab(PantopusRoute.messagesTab) },
                        onViewOffers = { dto ->
                            navController.navigate(ChildRoutes.listingOffers(dto.id, dto.title))
                        },
                        onEditListing = { dto ->
                            navController.navigate(ChildRoutes.editListing(dto.id))
                        },
                        items = rememberListingItemRoutes(navController),
                        trades = rememberTradeRoutes(navController),
                        onFindSimilar = {
                            // Back to the marketplace this listing was opened from, else open it.
                            if (!navController.popBackStack(ChildRoutes.MARKETPLACE, inclusive = false)) {
                                navController.navigate(ChildRoutes.MARKETPLACE)
                            }
                        },
                    )
                }
                composable(
                    route = ChildRoutes.LISTING_OFFERS,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.LISTING_OFFERS_ID_KEY) { type = NavType.StringType },
                            navArgument(ChildRoutes.LISTING_OFFERS_TITLE_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                        ),
                ) { entry ->
                    // Launch cut #3 (Marketplace): hidden for the first launch.
                    if (!LaunchFeatures.marketplace) return@composable LaunchCutPlaceholder("Listing offers", navController)
                    val listingId = entry.arguments?.getString(ChildRoutes.LISTING_OFFERS_ID_KEY).orEmpty()
                    val listingTitle = entry.arguments?.getString(ChildRoutes.LISTING_OFFERS_TITLE_KEY).orEmpty()
                    OfferInboxOr(navController, listingId, listingTitle) { tradeRoutes ->
                        ListingOffersScreen(
                            tradeRoutes = tradeRoutes,
                            onBack = { navController.popBackStack() },
                            onShareListing = {
                                appContext.shareText(
                                    "Check out this listing on Pantopus — ${InviteLinks.publicPageUrl(
                                        "/listing/${Uri.encode(listingId)}",
                                    )}",
                                    "Share listing",
                                )
                            },
                            onOpenBuyer = { buyer -> navController.navigate(ChildRoutes.publicProfile(buyer.id)) },
                            onMessageBuyer = { offer ->
                                offer.buyer?.let { buyer ->
                                    // The chat is with the buyer; the listing is its topic.
                                    val name = ListingOffersViewModel.displayName(buyer)
                                    navController.navigate(
                                        ChildRoutes.chatConversationFromPicker(
                                            userId = buyer.id,
                                            displayName = name,
                                            initials = initialsFromName(name),
                                            verified = false,
                                            locality = null,
                                            topicType = "listing",
                                            topicRefId = listingId,
                                            topicTitle = listingTitle.ifEmpty { "Listing" },
                                        ),
                                    )
                                }
                            },
                            onEditPrice = {
                                navController.navigate(
                                    ChildRoutes.editListing(
                                        listingId = listingId,
                                        jumpToStep = ListingComposeStep.Price.name,
                                    ),
                                )
                            },
                        )
                    }
                }
                composable(
                    route = ChildRoutes.INVOICE_DETAIL,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.INVOICE_DETAIL_ID_KEY) { type = NavType.StringType },
                            // Wave E: a mail coupon to take off the payment; absent everywhere else.
                            navArgument(InvoiceDetailViewModel.COUPON_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                            navArgument(InvoiceDetailViewModel.COUPON_OFFER_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                        ),
                ) {
                    InvoiceDetailScreen(onBack = { navController.popBackStack() })
                }
                composable(
                    route = TRADE_OFFER_PATTERN,
                    arguments =
                        listOf(
                            navArgument("listingId") { type = NavType.StringType },
                            navArgument("tradeId") { type = NavType.StringType },
                        ),
                ) { entry ->
                    if (!LaunchFeatures.marketplace) return@composable LaunchCutPlaceholder("Trade offer", navController)
                    TradeOfferPage(navController, entry)
                }
                composable(ChildRoutes.COMPOSE_LISTING) {
                    // Launch cut #3 (Marketplace): hidden for the first launch.
                    if (!LaunchFeatures.marketplace) return@composable LaunchCutPlaceholder("Marketplace", navController)
                    WithPreferenceLink(navController) {
                        ListingComposeWizardScreen(
                            onDismiss = { navController.popBackStack() },
                            onOpenListingDetail = { listingId ->
                                // Pop the wizard then push detail so Back returns to
                                // Marketplace, not the success screen.
                                navController.popBackStack()
                                navController.navigate(ChildRoutes.listingDetail(listingId))
                            },
                            onOpenPrivate = { id ->
                                navController.popBackStack()
                                navController.navigate(ChildRoutes.item(id))
                            },
                            privateHelp =
                                PrivateHelp(
                                    onVerifyHome = { navController.navigate(ChildRoutes.SETTINGS_VERIFICATION) },
                                    onPayouts = { navController.navigate(ChildRoutes.SETTINGS_PAYMENTS) },
                                ),
                        )
                    }
                }
                composable(
                    route = ChildRoutes.EDIT_LISTING,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.EDIT_LISTING_ID_KEY) { type = NavType.StringType },
                            navArgument(ChildRoutes.EDIT_LISTING_JUMP_TO_STEP_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                        ),
                ) {
                    // Launch cut #3 (Marketplace): hidden for the first launch.
                    if (!LaunchFeatures.marketplace) return@composable LaunchCutPlaceholder("Marketplace", navController)
                    WithPreferenceLink(navController) {
                        ListingComposeWizardScreen(
                            onDismiss = { navController.popBackStack() },
                            onOpenListingDetail = { _ -> navController.popBackStack() },
                            onListingUpdated = { _ ->
                                // Pop the edit wizard. The detail / offers screen
                                // underneath refreshes from its own LaunchedEffect.
                                navController.popBackStack()
                            },
                        )
                    }
                }
                taskAlertsRoute(navController)
                composable(ChildRoutes.GIGS_FEED) { entry ->
                    // Launch cut #4 (Open Gigs): hidden for the first launch.
                    if (!LaunchFeatures.openGigs) return@composable LaunchCutPlaceholder("Open tasks", navController)
                    GigsFeedScreen(
                        onOpenGig = { gigId -> navController.navigate(ChildRoutes.gigDetail(gigId)) },
                        onCompose = { category -> navController.navigate(ChildRoutes.composeGig(category.key)) },
                        onOpenMap = { category -> navController.navigate(ChildRoutes.tasksMap(category.key)) },
                        onOpenSearch = { navController.navigate(ChildRoutes.GIG_SEARCH) },
                        onBack = { navController.popBackStack() },
                        onOpenSupportTrain = { trainId ->
                            navController.navigate(ChildRoutes.supportTrainDetail(trainId))
                        },
                        onOpenMyTasks = { navController.navigate(ChildRoutes.MY_TASKS) },
                        onOpenMySupportTrains = { navController.navigate(ChildRoutes.SUPPORT_TRAINS) },
                        onFindWork = rememberFindWorkOpener(navController),
                        onOpenDraft = rememberDraftOpener { id -> navController.openOnce(ChildRoutes.composeGigDraft(id)) },
                        onEditGig = { gigId -> navController.navigate(ChildRoutes.editGig(gigId)) },
                        alerts = rememberTaskAlertsLink(navController, entry),
                    )
                }
                composable(ChildRoutes.GIG_SEARCH_ROUTE, arguments = searchWordsArgument) { entry ->
                    if (!LaunchFeatures.openGigs) return@composable LaunchCutPlaceholder("Task search", navController)
                    GigSearchScreen(
                        startsWith = entry.arguments?.getString(ChildRoutes.SEARCH_WORDS_KEY),
                        onOpenGig = { gigId -> navController.navigate(ChildRoutes.gigDetail(gigId)) },
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(ChildRoutes.GIG_SEARCH) {
                    // Launch cut #4 (Open Gigs): hidden for the first launch.
                    if (!LaunchFeatures.openGigs) return@composable LaunchCutPlaceholder("Task search", navController)
                    GigSearchScreen(
                        onOpenGig = { gigId -> navController.navigate(ChildRoutes.gigDetail(gigId)) },
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(ChildRoutes.BEACON_SEARCH) {
                    // Launch cut #1 (Beacon): hidden for the first launch.
                    if (!LaunchFeatures.beacon) return@composable LaunchCutPlaceholder("Beacon search", navController)
                    UniversalSearchScreen(
                        initialTab = app.pantopus.android.ui.screens.universal_search.UniversalSearchTab.Beacons,
                        onOpen = { destination -> navController.navigate(routeForUniversalSearch(destination)) },
                        onBrowseNearbyBusinesses = {
                            navController.navigate(if (businessMapOn) ChildRoutes.BUSINESS_MAP else ChildRoutes.DISCOVER_BUSINESSES)
                        },
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.UNIVERSAL_SEARCH_ROUTE,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.UNIVERSAL_SEARCH_WORDS_KEY) {
                                type = NavType.StringType
                                nullable = true
                            },
                        ),
                ) { entry ->
                    UniversalSearchScreen(
                        initialWords = entry.arguments?.getString(ChildRoutes.UNIVERSAL_SEARCH_WORDS_KEY).orEmpty(),
                        goTo = goToRoutes,
                        onInvite = { inviteShare.share(appContext, InviteLinks.INVITE_MESSAGE, "Invite to Pantopus") },
                        onOpenCard = { kind, going ->
                            navController.navigate(kind?.let { ChildRoutes.card(it, going) } ?: ChildRoutes.CARD_SHEET)
                        },
                        onOpen = { destination ->
                            navController.navigate(routeForUniversalSearch(destination))
                        },
                        onBrowseNearbyBusinesses = {
                            navController.navigate(if (businessMapOn) ChildRoutes.BUSINESS_MAP else ChildRoutes.DISCOVER_BUSINESSES)
                        },
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.GIG_DETAIL,
                    arguments = listOf(navArgument(ChildRoutes.GIG_DETAIL_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    GigDetailScreen(
                        deals = rememberGigDealRoutes(navController, entry.arguments?.getString(ChildRoutes.GIG_DETAIL_ID_KEY).orEmpty()),
                        onBack = { navController.popBackStack() },
                        people =
                            remember(navController) {
                                GigPersonRoutes(
                                    onProfile = { userId -> navController.navigate(ChildRoutes.publicProfile(userId)) },
                                    onQuote = { roomId, messageId, name ->
                                        navController.navigate(
                                            ChildRoutes.chatConversationRoom(
                                                roomId = roomId,
                                                displayName = name,
                                                initials = name.take(1).uppercase(),
                                                verified = false,
                                                scrollToMessageId = messageId,
                                            ),
                                        )
                                    },
                                    onVisit = navController::openVisit,
                                )
                            },
                        onOpenPayouts = { navController.navigate(ChildRoutes.SETTINGS_PAYMENTS) },
                        onCreateBusiness = { navController.navigate(ChildRoutes.CREATE_BUSINESS) },
                        onEditProfile = { navController.navigate(ChildRoutes.EDIT_PROFILE) },
                        onOpenChat = { roomId, displayName, initials, verified, asBusinessUserId ->
                            navController.navigate(
                                ChildRoutes.chatConversationRoom(
                                    roomId = roomId,
                                    displayName = displayName,
                                    initials = initials,
                                    verified = verified,
                                    asBusinessUserId = asBusinessUserId,
                                ),
                            )
                        },
                    )
                }
                composable(
                    route = ChildRoutes.NEARBY_MAP_FOR_GIGS,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.NEARBY_MAP_FOR_GIGS_CATEGORY_KEY) {
                                type = NavType.StringType
                                defaultValue = GigsCategory.All.key
                            },
                        ),
                ) { entry ->
                    // Launch cut #4 (Open Gigs): hidden for the first launch.
                    if (!LaunchFeatures.openGigs) return@composable LaunchCutPlaceholder("Tasks map", navController)
                    val raw =
                        entry.arguments?.getString(ChildRoutes.NEARBY_MAP_FOR_GIGS_CATEGORY_KEY) ?: GigsCategory.All.key
                    TasksMapScreen(
                        onOpenTask = { taskId -> navController.navigate(ChildRoutes.gigDetail(taskId)) },
                        onCompose = { category -> navController.navigate(ChildRoutes.composeGig(category.key)) },
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.QUICK_POST_GIG,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.QUICK_POST_GIG_CATEGORY_KEY) {
                                type = NavType.StringType
                                defaultValue = GigsCategory.All.key
                            },
                            // P4 — set when opened as the owner's gig editor;
                            // PostGigV1ViewModel reads it via SavedStateHandle.
                            navArgument(ChildRoutes.QUICK_POST_GIG_EDIT_ID_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                            navArgument(ChildRoutes.QUICK_POST_GIG_QUIET_KEY) {
                                type = NavType.BoolType
                                defaultValue = false
                            },
                        ),
                ) { entry ->
                    // Launch cut #4 (Open Gigs): posting and editing an open task are hidden.
                    if (!LaunchFeatures.openGigs) return@composable LaunchCutPlaceholder("Posting tasks", navController)
                    val raw = entry.arguments?.getString(ChildRoutes.QUICK_POST_GIG_CATEGORY_KEY) ?: GigsCategory.All.key
                    WithPreferenceLink(navController) {
                        PostGigV1Screen(
                            onDismiss = { navController.popBackStack() },
                            onPosted = { gigId ->
                                navController.popBackStack()
                                navController.navigate(ChildRoutes.gigDetail(gigId))
                            },
                            preselectedCategoryKey = raw,
                        )
                    }
                }
                composable(
                    route = ChildRoutes.COMPOSE_GIG,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.COMPOSE_GIG_CATEGORY_KEY) {
                                type = NavType.StringType
                                defaultValue = GigsCategory.All.key
                            },
                            // A seasonal-checklist "Hire"; GigComposeViewModel reads them via SavedStateHandle.
                            navArgument(ChildRoutes.COMPOSE_GIG_CHECKLIST_HOME_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                            navArgument(ChildRoutes.COMPOSE_GIG_CHECKLIST_ITEM_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                            optionalStringNavArg(ChildRoutes.COMPOSE_GIG_WORDS_KEY),
                            optionalStringNavArg(GigComposeViewModel.DRAFT_KEY),
                        ),
                ) { entry ->
                    // Launch cut #4 (Open Gigs): hidden for the first launch.
                    if (!LaunchFeatures.openGigs) return@composable LaunchCutPlaceholder("Posting tasks", navController)
                    val raw = entry.arguments?.getString(ChildRoutes.COMPOSE_GIG_CATEGORY_KEY) ?: GigsCategory.All.key
                    WithPreferenceLink(navController) {
                        GigComposeWizardScreen(
                            onDismiss = { navController.popBackStack() },
                            onOpenGigDetail = { gigId ->
                                navController.popBackStack()
                                navController.navigate(ChildRoutes.gigDetail(gigId))
                            },
                            onEditGig = { gigId ->
                                navController.popBackStack()
                                navController.navigate(ChildRoutes.editGig(gigId))
                            },
                            onPermission = { dealId, gigId ->
                                // Back from there leads to the task: it is posted, and stays so.
                                navController.popBackStack()
                                navController.navigate(ChildRoutes.gigDetail(gigId))
                                navController.openOnce(HoldPages.permission(dealId, gigId))
                            },
                            preselectedCategoryKey = raw,
                        )
                    }
                }
                composable(
                    route = ChildRoutes.COMPOSE_POST,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.COMPOSE_INTENT_KEY) {
                                type = NavType.StringType
                                defaultValue = PulseIntent.All.key
                            },
                            navArgument(ChildRoutes.COMPOSE_BODY_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.COMPOSE_TITLE_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.COMPOSE_DRAFT_FIELDS_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.COMPOSE_ATTACHMENT_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(ChildRoutes.COMPOSE_QUOTE_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument(MADE_FROM_KEY) {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                        ),
                ) { entry ->
                    val raw = entry.arguments?.getString(ChildRoutes.COMPOSE_INTENT_KEY) ?: PulseIntent.All.key
                    val feedIntent = PulseIntent.entries.firstOrNull { it.key == raw }
                    PulseComposeFlowScreen(
                        onBack = { navController.popBackStack() },
                        // A post made here: Pulse's "Post to Pulse" pointer has nothing more to teach.
                        onPosted = { guidance?.note(GuidanceFlags.POSTED) },
                        prefillFeedIntent = feedIntent,
                        prefillDraft = PulseComposeDraftFields.decode(entry.arguments?.getString(ChildRoutes.COMPOSE_DRAFT_FIELDS_KEY)),
                        // "Before you ask": the post opens on top; back returns to the draft.
                        onOpenPost = { postId -> navController.navigate(ChildRoutes.pulsePost(postId)) },
                        prefillAttachment = skyShareFile(appContext, entry.arguments?.getString(ChildRoutes.COMPOSE_ATTACHMENT_KEY)),
                        quotedPostId = entry.arguments?.getString(ChildRoutes.COMPOSE_QUOTE_KEY)?.takeIf { it.isNotBlank() },
                        newNames = pulseReinvented,
                        opensOnWords = entry.arguments?.getString(MADE_FROM_KEY) in listOf(MADE_FROM_PULSE, MADE_ON_WORDS),
                    )
                }
                composable(
                    route = ChildRoutes.EDIT_POST,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.EDIT_POST_POST_ID_KEY) {
                                type = NavType.StringType
                            },
                        ),
                ) { entry ->
                    PulseComposeFlowScreen(
                        onBack = { navController.popBackStack() },
                        editingPostId = entry.arguments?.getString(ChildRoutes.EDIT_POST_POST_ID_KEY),
                        newNames = pulseReinvented,
                    )
                }
                composable(
                    route = ChildRoutes.NOTIFICATIONS_ROUTE,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.NOTIFICATIONS_CONTEXT_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                        ),
                ) {
                    // The VM reads `context` from SavedStateHandle; a plain
                    // `notifications` navigate leaves it null (unscoped list).
                    NotificationsScreen(
                        onBack = { navController.popBackStack() },
                        onOpenGig = { gigId -> navController.navigate(ChildRoutes.gigDetail(gigId)) },
                    )
                }
                composable(
                    route = ChildRoutes.CONNECTIONS_ROUTE,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.CONNECTIONS_TAB_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                        ),
                ) {
                    ConnectionsScreen(
                        onBack = { navController.popBackStack() },
                        onOpenChat = { target: ConnectionsChatTarget ->
                            val row =
                                ConversationRowContent(
                                    id = target.userId,
                                    variant = ConversationRowVariant.Dm,
                                    displayName = target.displayName,
                                    initials = target.initials,
                                    avatarUrl = null,
                                    identityChip = null,
                                    verified = target.verified,
                                    preview = "",
                                    timeLabel = "",
                                    unread = 0,
                                    pinned = false,
                                    topicKinds = emptySet(),
                                    storageKey = "person:${target.userId}",
                                )
                            navController.navigate(ChildRoutes.chatConversation(row))
                        },
                        onFindPeople = {
                            navController.navigate(ChildRoutes.UNIVERSAL_SEARCH)
                        },
                        onOpenProfile = { userId -> navController.navigate(ChildRoutes.publicProfile(userId)) },
                        onOpenBlockedUsers = { navController.navigate(ChildRoutes.SETTINGS_BLOCKED_USERS) },
                    )
                }
                composable(ChildRoutes.DISCOVER_HUB) {
                    // Launch cut #6/#4/#3 (Discover hub): hidden for the first launch.
                    if (!(LaunchFeatures.businessDirectory && LaunchFeatures.openGigs && LaunchFeatures.marketplace)) {
                        return@composable LaunchCutPlaceholder("Discover", navController)
                    }
                    DiscoverHubScreen(
                        onBack = { navController.popBackStack() },
                        onSelect = { target ->
                            when (target) {
                                is DiscoverHubTarget.Person ->
                                    navController.navigate(ChildRoutes.publicProfile(target.userId))
                                is DiscoverHubTarget.Business ->
                                    navController.navigate(ChildRoutes.businessProfile(target.businessId))
                                is DiscoverHubTarget.Gig ->
                                    navController.navigate(ChildRoutes.gigDetail(target.gigId))
                                is DiscoverHubTarget.Listing ->
                                    navController.navigate(ChildRoutes.listingDetail(target.listingId))
                                is DiscoverHubTarget.Post ->
                                    navController.navigate(ChildRoutes.pulsePost(target.postId))
                                DiscoverHubTarget.SeeAllPeople ->
                                    navController.navigate(ChildRoutes.CONNECTIONS)
                                DiscoverHubTarget.SeeAllBusinesses ->
                                    navController.navigate(
                                        if (businessMapOn) ChildRoutes.BUSINESS_MAP else ChildRoutes.DISCOVER_BUSINESSES,
                                    )
                                DiscoverHubTarget.SeeAllGigs ->
                                    navController.navigate(ChildRoutes.GIGS_FEED)
                                DiscoverHubTarget.SeeAllListings ->
                                    navController.navigate(ChildRoutes.MARKETPLACE)
                                DiscoverHubTarget.SeeAllPosts ->
                                    navController.navigate(ChildRoutes.PULSE_FEED)
                            }
                        },
                        onOpenMap = { navController.navigate(ChildRoutes.EXPLORE) },
                    )
                }
                // "Order, book & shop" (nav simplification spec 2.1b). Without the business directory (launch cut #6) the
                // doorway is Search, as the spec's fallback says.
                composable(ChildRoutes.ORDER_BOOK_SHOP) {
                    if (!LaunchFeatures.businessDirectory) {
                        return@composable UniversalSearchScreen(
                            onOpen = { destination -> navController.navigate(routeForUniversalSearch(destination)) },
                            goTo = goToRoutes,
                            onOpenCard = { kind, going ->
                                navController.navigate(kind?.let { ChildRoutes.card(it, going) } ?: ChildRoutes.CARD_SHEET)
                            },
                            onBack = { navController.popBackStack() },
                        )
                    }
                    val dispatchOn = guidance?.repository?.state?.collectAsStateWithLifecycle()?.value?.dispatch == true
                    OrderBookShopScreen(
                        routes =
                            OrderBookShopRoutes(
                                onBack = { navController.popBackStack() },
                                onBusiness = { id ->
                                    navController.navigate(ChildRoutes.businessProfile(id, source = BusinessBeaconSource.Search.key))
                                },
                                // As Search's Items open it.
                                onItem = { businessId, itemId, orderable, placeId ->
                                    navController.navigate(
                                        routeForUniversalSearch(UniversalSearchDestination.Item(businessId, itemId, orderable, placeId)),
                                    )
                                },
                                onMap =
                                    { opening: BusinessMapOpening -> navController.navigate(ChildRoutes.businessMap(opening)) }
                                        .takeIf { businessMapOn },
                                onAskLocalPros = ({ navController.navigate(ChildRoutes.dispatchAsk(null)) }).takeIf { dispatchOn },
                                onSearchAll = { words -> navController.navigate(ChildRoutes.universalSearch(words)) },
                                onOpenBag = { navController.openBag(it) },
                                onOpenRewards = { navController.navigate(ChildRoutes.myOrders(ActivitySegment.Rewards)) },
                                onAddHome = { navController.navigate(ChildRoutes.ADD_HOME) },
                                onMarketplace =
                                    ({ navController.navigate(ChildRoutes.MARKETPLACE) }).takeIf { LaunchFeatures.marketplace },
                                onInviteBusiness = {
                                    inviteShare.withLink { link ->
                                        appContext.composeEmail(
                                            subject = "Join Pantopus",
                                            body =
                                                "I'd love to see your business on Pantopus — people near " +
                                                    "me are looking for trusted local pros. $link",
                                        )
                                    }
                                },
                                onOpenCard = { kind, going ->
                                    navController.navigate(kind?.let { ChildRoutes.card(it, going) } ?: ChildRoutes.CARD_SHEET)
                                },
                                goTo = goToRoutes,
                            ),
                    )
                }
                composable(ChildRoutes.DISCOVER_BUSINESSES) {
                    if (businessMapOn) {
                        LaunchedEffect(Unit) {
                            navController.navigate(ChildRoutes.BUSINESS_MAP) {
                                popUpTo(ChildRoutes.DISCOVER_BUSINESSES) { inclusive = true }
                            }
                        }
                        return@composable
                    }
                    // Launch cut #6 (Business directory): hidden for the first launch.
                    if (!LaunchFeatures.businessDirectory) return@composable LaunchCutPlaceholder("Business directory", navController)
                    DiscoverBusinessesScreen(
                        onBack = { navController.popBackStack() },
                        onSelect = { target ->
                            when (target) {
                                is DiscoverBusinessesTarget.Business ->
                                    navController.navigate(
                                        ChildRoutes.businessProfile(target.businessId, source = BusinessBeaconSource.Search.key),
                                    )
                                is DiscoverBusinessesTarget.Listing ->
                                    navController.navigate(ChildRoutes.BUSINESS_MAP)
                                DiscoverBusinessesTarget.SetHomeAddress ->
                                    navController.navigate(ChildRoutes.ADD_HOME)
                                DiscoverBusinessesTarget.InviteBusiness ->
                                    inviteShare.withLink { link ->
                                        appContext.composeEmail(
                                            subject = "Join Pantopus",
                                            body =
                                                "I'd love to see your business on Pantopus — people near " +
                                                    "me are looking for trusted local pros. $link",
                                        )
                                    }
                            }
                        },
                    )
                }
                composable(ChildRoutes.OFFERS) {
                    // Launch cut #4 (Open Gigs): hidden for the first launch.
                    if (!LaunchFeatures.openGigs) return@composable LaunchCutPlaceholder("Offers", navController)
                    OffersScreen(
                        onBack = { navController.popBackStack() },
                        onOpenOfferDetail = { dto ->
                            val gigId = dto.gigId ?: dto.gig?.id
                            if (!gigId.isNullOrBlank()) {
                                navController.navigate(ChildRoutes.gigDetail(gigId))
                            }
                        },
                        onBrowseListings = { navController.navigate(ChildRoutes.MARKETPLACE) },
                        onPostTask = { navController.navigate(ChildRoutes.COMPOSE_TASK) },
                    )
                }
                composable(ChildRoutes.MY_BIDS) {
                    // Launch cut #4 (Open Gigs): hidden for the first launch.
                    if (!LaunchFeatures.openGigs) return@composable LaunchCutPlaceholder("My bids", navController)
                    MyBidsScreen(
                        onBack = { navController.popBackStack() },
                        onOpenVisit = navController::openVisit,
                        onOpenBid = { dto ->
                            val gigId = dto.gigId ?: dto.gig?.id
                            if (!gigId.isNullOrBlank()) {
                                navController.navigate(ChildRoutes.gigDetail(gigId))
                            }
                        },
                        onBrowseTasks = { navController.navigate(ChildRoutes.GIGS_FEED) },
                        onEditInForm = rememberBidFormOpener(navController),
                        onMessageClient = { dto ->
                            // Push to gig detail; "Message poster" is wired there.
                            val gigId = dto.gigId ?: dto.gig?.id
                            if (!gigId.isNullOrBlank()) {
                                navController.navigate(ChildRoutes.gigDetail(gigId))
                            }
                        },
                        // Edit-bid + Leave-review are presented as sheets from
                        // inside the screen (P3.4) — no router wiring needed.
                    )
                }
                composable(ChildRoutes.MY_TASKS) {
                    MyTasksScreen(
                        onBack = { navController.popBackStack() },
                        onOpenTask = { dto -> navController.navigate(ChildRoutes.gigDetail(dto.id)) },
                        onOpenBids = { dto -> navController.navigate(ChildRoutes.gigDetail(dto.id)) },
                        // P4 — Edit reopens the V1 quick-post screen prefilled.
                        onEditTask = { dto -> navController.navigate(ChildRoutes.editGig(dto.id)) },
                        onMessageWorker = { dto -> navController.navigate(ChildRoutes.gigDetail(dto.id)) },
                        onLeaveReview = { dto -> navController.navigate(ChildRoutes.gigDetail(dto.id)) },
                        onPostTask = { navController.navigate(ChildRoutes.COMPOSE_TASK) },
                        onRepost = { navController.navigate(ChildRoutes.COMPOSE_TASK) },
                        onRebook = { categoryKey ->
                            navController.navigate(ChildRoutes.composeGig(categoryKey))
                        },
                        onOpenVisit = navController::openVisit,
                    )
                }
                composable(ChildRoutes.COMPOSE_TASK) {
                    // Launch cut #4 (Open Gigs): hidden for the first launch.
                    if (!LaunchFeatures.openGigs) return@composable LaunchCutPlaceholder("Posting tasks", navController)
                    WithPreferenceLink(navController) {
                        GigComposeWizardScreen(
                            onDismiss = { navController.popBackStack() },
                            onOpenGigDetail = { gigId ->
                                navController.popBackStack()
                                navController.navigate(ChildRoutes.gigDetail(gigId))
                            },
                            onEditGig = { gigId ->
                                navController.popBackStack()
                                navController.navigate(ChildRoutes.editGig(gigId))
                            },
                            onPermission = { dealId, gigId ->
                                // Back from there leads to the task: it is posted, and stays so.
                                navController.popBackStack()
                                navController.navigate(ChildRoutes.gigDetail(gigId))
                                navController.openOnce(HoldPages.permission(dealId, gigId))
                            },
                            preselectedCategoryKey = null,
                        )
                    }
                }
                composable(
                    route = ChildRoutes.MY_POSTS_ROUTE,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.MY_POSTS_TAB_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                        ),
                ) { entry ->
                    MyPostsScreen(
                        onBack = { navController.popBackStack() },
                        onOpenPost = { dto -> navController.navigate(ChildRoutes.pulsePost(dto.id)) },
                        onCompose = { navController.navigate(ChildRoutes.newPost(pulseReinvented)) },
                        onEditPost = { dto -> navController.navigate(ChildRoutes.editPost(dto.id)) },
                        initialTab = entry.arguments?.getString(ChildRoutes.MY_POSTS_TAB_KEY),
                        onQuotePost = { postId -> navController.navigate(ChildRoutes.quotePost(postId)) },
                    )
                }
                composable(ChildRoutes.MENU) {
                    SettingsIndexScreen(
                        onClose = { navController.popBackStack() },
                        onNavigate = { route ->
                            when (route) {
                                SettingsRoute.Notifications -> navController.navigate(ChildRoutes.SETTINGS_NOTIFICATIONS)
                                SettingsRoute.Privacy -> navController.navigate(ChildRoutes.SETTINGS_PRIVACY)
                                // Launch cut #2 (Personas): with the Identity Center hidden,
                                // "Visibility preferences" opens the privacy settings themselves.
                                SettingsRoute.IdentityCenter ->
                                    navController.navigate(
                                        if (LaunchFeatures.personas) ChildRoutes.IDENTITY_CENTER else ChildRoutes.SETTINGS_PRIVACY,
                                    )
                                SettingsRoute.EditProfile -> navController.navigate(ChildRoutes.EDIT_PROFILE)
                                SettingsRoute.Password -> navController.navigate(ChildRoutes.SETTINGS_PASSWORD)
                                SettingsRoute.Verification -> navController.navigate(ChildRoutes.SETTINGS_VERIFICATION)
                                SettingsRoute.Devices -> navController.navigate(ChildRoutes.SETTINGS_DEVICES)
                                SettingsRoute.Blocks -> navController.navigate(ChildRoutes.SETTINGS_BLOCKED_USERS)
                                // Parked until P8.5 — see docs/t6-open-questions-decisions.md Q7.
                                SettingsRoute.DataExport -> navController.navigate(ChildRoutes.SETTINGS_DATA_EXPORT)
                                SettingsRoute.DeleteAccount -> navController.navigate(ChildRoutes.SETTINGS_PRIVACY_DELETE)
                                SettingsRoute.Memory -> navController.navigate(ChildRoutes.SETTINGS_MEMORY)
                                SettingsRoute.Rules -> navController.navigate(ChildRoutes.SETTINGS_RULES)
                                SettingsRoute.WaysICanHelp -> navController.navigate(ChildRoutes.SETTINGS_WAYS_I_CAN_HELP)
                                // P5.2 / A14.6 — Settings → Payments (payments-out · Stripe
                                // setup · payout routing). Distinct from A10.10 Wallet
                                // (earnings-in) which lives at `ChildRoutes.WALLET` and
                                // is reachable via the Wallet tab + `pantopus://wallet`
                                // deep link.
                                SettingsRoute.PaymentsPayouts -> navController.navigate(ChildRoutes.SETTINGS_PAYMENTS)
                                SettingsRoute.Help -> navController.navigate(ChildRoutes.SETTINGS_HELP)
                                SettingsRoute.Legal -> navController.navigate(ChildRoutes.SETTINGS_LEGAL)
                                SettingsRoute.About -> navController.navigate(ChildRoutes.SETTINGS_ABOUT)
                                SettingsRoute.ReviewClaims -> {
                                    // Close settings, push the admin queue.
                                    navController.popBackStack()
                                    navController.navigate(ChildRoutes.REVIEW_CLAIMS)
                                }
                                SettingsRoute.DidSignOut -> navController.popBackStack()
                                SettingsRoute.StorageData -> navController.navigate(ChildRoutes.SETTINGS_STORAGE)
                            }
                        },
                    )
                }
                composable(ChildRoutes.EDIT_PROFILE) {
                    EditProfileScreen(
                        onBack = { navController.popBackStack() },
                        onOpenMyHomes = { navController.navigate(ChildRoutes.MY_HOMES) },
                    )
                }
                composable(ChildRoutes.EDIT_PROFILE_CITY) {
                    EditProfileScreen(
                        onBack = { navController.popBackStack() },
                        onOpenMyHomes = { navController.navigate(ChildRoutes.MY_HOMES) },
                        openCity = true,
                    )
                }
                composable(ChildRoutes.SETTINGS_NOTIFICATIONS) {
                    NotificationSettingsScreen(onBack = { navController.popBackStack() })
                }
                composable(ChildRoutes.SETTINGS_STORAGE) {
                    StorageDataScreen(onBack = { navController.popBackStack() })
                }
                // Privacy, from the top or (Settings' "Delete account") at its Delete part: one screen, two addresses.
                listOf(ChildRoutes.SETTINGS_PRIVACY, ChildRoutes.SETTINGS_PRIVACY_DELETE).forEach { privacyRoute ->
                    composable(privacyRoute) {
                        PrivacySettingsScreen(
                            onBack = { navController.popBackStack() },
                            onOpen = { link ->
                                navController.navigate(
                                    when (link) {
                                        PrivacyLink.DataExport -> ChildRoutes.SETTINGS_DATA_EXPORT
                                        PrivacyLink.PrivacyPolicy -> ChildRoutes.settingsLegalContent(LegalDocument.Privacy.rowId)
                                        PrivacyLink.EditProfile -> ChildRoutes.EDIT_PROFILE
                                        PrivacyLink.BusinessesThatKnowMe -> ChildRoutes.SETTINGS_BUSINESSES_THAT_KNOW_ME
                                        PrivacyLink.Wallet -> ChildRoutes.WALLET
                                    },
                                )
                            },
                            atDelete = privacyRoute == ChildRoutes.SETTINGS_PRIVACY_DELETE,
                        )
                    }
                }
                composable(ChildRoutes.SETTINGS_BUSINESSES_THAT_KNOW_ME) {
                    BusinessesThatKnowMeScreen(onBack = { navController.popBackStack() })
                }
                composable(ChildRoutes.SETTINGS_BLOCKED_USERS) {
                    BlockedUsersScreen(onBack = { navController.popBackStack() })
                }
                composable(ChildRoutes.SETTINGS_MEMORY) {
                    MemorySettingsScreen(onBack = { navController.popBackStack() }, onOpen = navController::openMemory)
                }
                takenCarePages(navController, takenCare)
                dealPages(navController)
                visitPages(navController)
                localRequestRoutes(navController, localRequestExternalRoutes)
                learningPages(navController)
                tablePages(navController)
                composable(
                    route = ChildRoutes.SELL_ITEM,
                    arguments = listOf(optionalStringNavArg(SellItemViewModel.HOME_ID_KEY)),
                ) {
                    SellItemScreen(
                        onBack = { navController.popBackStack() },
                        onDone = { id ->
                            navController.navigate(ChildRoutes.item(id)) { popUpTo(ChildRoutes.SELL_ITEM) { inclusive = true } }
                        },
                    )
                }
                composable(
                    route = ChildRoutes.WANT,
                    arguments = listOf(optionalStringNavArg(WantViewModel.HOME_ID_KEY)),
                ) {
                    WantScreen(
                        onBack = { navController.popBackStack() },
                        onOpened = { id ->
                            navController.navigate(ChildRoutes.item(id)) { popUpTo(ChildRoutes.WANT) { inclusive = true } }
                        },
                    )
                }
                composable(
                    route = ChildRoutes.ITEM,
                    arguments = listOf(navArgument(ItemViewModel.ITEM_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    val itemId = entry.arguments?.getString(ItemViewModel.ITEM_ID_KEY).orEmpty()
                    ItemScreen(
                        onBack = { navController.popBackStack() },
                        onOpenItem = { id -> navController.navigate(ChildRoutes.item(id)) },
                        onAskPeople = { words -> navController.navigate(ChildRoutes.dispatchAsk(null, words)) },
                        privates = rememberPrivateThingRoutes(navController, itemId),
                        onHandle = rememberHeadsUpHandler(navController, itemId),
                    )
                }
                composable(
                    route = ChildRoutes.CREW_DAY,
                    arguments =
                        listOf(
                            navArgument(CrewDayViewModel.GROUP_ID_KEY) { type = NavType.StringType },
                            optionalStringNavArg(CrewDayViewModel.BUSINESS_ID_KEY),
                        ),
                ) {
                    CrewDayScreen(
                        onBack = { navController.popBackStack() },
                        onOpenHome = { id, business -> navController.navigate(ChildRoutes.dispatch(id, business)) },
                    )
                }
                composable(ChildRoutes.SETTINGS_WAYS_I_CAN_HELP) {
                    WaysICanHelpScreen(
                        onBack = { navController.popBackStack() },
                        onOpenPayouts = { navController.navigate(ChildRoutes.SETTINGS_PAYMENTS) },
                        onVerifyHome = { navController.navigate(ChildRoutes.SETTINGS_VERIFICATION) },
                    )
                }
                composable(ChildRoutes.SETTINGS_PASSWORD) {
                    PasswordChangeScreen(onBack = { navController.popBackStack() })
                }
                composable(ChildRoutes.SETTINGS_VERIFICATION) {
                    VerificationCenterScreen(
                        onBack = { navController.popBackStack() },
                        onOpenVerificationHomes = { navController.navigate(ChildRoutes.MY_HOMES) },
                    )
                }
                composable(ChildRoutes.SETTINGS_DEVICES) {
                    DevicesScreen(onBack = { navController.popBackStack() })
                }
                composable(ChildRoutes.SETTINGS_DATA_EXPORT) {
                    val context = androidx.compose.ui.platform.LocalContext.current
                    var showsEmailFallback by remember { mutableStateOf(false) }
                    DataExportScreen(
                        onBack = { navController.popBackStack() },
                        onEmailPrivacy = {
                            showsEmailFallback =
                                !context.openMailto("mailto:privacy@pantopus.com?subject=Data%20export%20request")
                        },
                    )
                    if (showsEmailFallback) {
                        EmailFallbackDialog("privacy@pantopus.com") { showsEmailFallback = false }
                    }
                }
                composable(ChildRoutes.SETTINGS_HELP) {
                    val context = androidx.compose.ui.platform.LocalContext.current
                    var showsEmailFallback by remember { mutableStateOf(false) }
                    HelpCenterScreen(
                        onBack = { navController.popBackStack() },
                        onEmailSupport = {
                            showsEmailFallback = !context.openMailto("mailto:support@pantopus.com?subject=Help")
                        },
                        onSendFeedback = { navController.navigate(ChildRoutes.feedbackAbout(null)) },
                        onOpenTips = { navController.navigate(ChildRoutes.GUIDANCE_TIPS) }.takeIf { guidance?.tipsAvailable() == true },
                    )
                    if (showsEmailFallback) {
                        EmailFallbackDialog("support@pantopus.com") { showsEmailFallback = false }
                    }
                }
                composable(ChildRoutes.SETTINGS_FEEDBACK, arguments = listOf(optionalStringNavArg(FEEDBACK_ABOUT_KEY))) {
                    SendFeedbackScreen(onBack = { navController.popBackStack() })
                }
                composable(ChildRoutes.GUIDANCE_TIPS) {
                    GuidanceTipsScreen(onBack = { navController.popBackStack() })
                }
                composable(ChildRoutes.SETTINGS_LEGAL) {
                    LegalIndexScreen(
                        onBack = { navController.popBackStack() },
                        onSelectDocument = { doc ->
                            navController.navigate(ChildRoutes.settingsLegalContent(doc.rowId))
                        },
                    )
                }
                composable(
                    route = ChildRoutes.SETTINGS_LEGAL_CONTENT,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.SETTINGS_LEGAL_DOC_KEY) {
                                type = NavType.StringType
                            },
                        ),
                ) { entry ->
                    val docId = entry.arguments?.getString(ChildRoutes.SETTINGS_LEGAL_DOC_KEY).orEmpty()
                    val doc = LegalDocument.entries.firstOrNull { it.rowId == docId }
                    if (doc != null) {
                        LegalContentScreen(document = doc, onBack = { navController.popBackStack() })
                    } else {
                        LegalEmptyState(onBack = { navController.popBackStack() })
                    }
                }
                composable(ChildRoutes.SETTINGS_ABOUT) {
                    AboutScreen(onBack = { navController.popBackStack() })
                }
                composable(ChildRoutes.SETTINGS_PAYMENTS) {
                    PaymentsScreen(
                        onBack = { navController.popBackStack() },
                        onOpenWallet = { navController.navigate(ChildRoutes.WALLET) },
                    )
                }
                composable(
                    route = ChildRoutes.PRIVACY_HANDSHAKE,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.PRIVACY_HANDSHAKE_HANDLE_KEY) {
                                type = NavType.StringType
                            },
                            navArgument(ChildRoutes.PRIVACY_HANDSHAKE_PRESELECTED_TIER_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                        ),
                ) {
                    // Launch cut #1 (Beacon): hidden for the first launch.
                    if (!LaunchFeatures.beacon) return@composable LaunchCutPlaceholder("Following", navController)
                    PrivacyHandshakeScreen(
                        onDismiss = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.TOKEN_ACCEPT,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.TOKEN_ACCEPT_TOKEN_KEY) {
                                type = NavType.StringType
                            },
                            navArgument("leaseInvitation") {
                                type = NavType.BoolType
                                defaultValue = false
                            },
                        ),
                ) {
                    TokenAcceptScreen(
                        onDismiss = { navController.popBackStack() },
                    )
                }
                mailComposable(
                    navController,
                    ChildRoutes.CEREMONIAL_MAIL_ROUTE,
                    arguments =
                        listOf(
                            navArgument(CeremonialMailViewModel.LETTER_TO_USER_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                            navArgument(CeremonialMailViewModel.LETTER_TO_NAME_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                            optionalStringNavArg(AIComposerDrafts.KEY),
                        ),
                ) {
                    if (!LaunchFeatures.mailbox) return@mailComposable LaunchCutPlaceholder("Mailbox", navController)
                    // Launch cut #8 (Mail extras): hidden for the first launch.
                    if (!LaunchFeatures.mailExtras) return@mailComposable LaunchCutPlaceholder("Letters", navController)
                    CeremonialMailWizardScreen(
                        onDismiss = { navController.popBackStack() },
                        onOpenMail = { mailId ->
                            navController.popBackStack()
                            navController.navigate(ChildRoutes.mailboxItemDetail(mailId))
                        },
                    )
                }
                mailComposable(
                    navController,
                    route = ChildRoutes.CEREMONIAL_MAIL_OPEN,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.CEREMONIAL_MAIL_OPEN_ID_KEY) {
                                type = NavType.StringType
                            },
                        ),
                ) {
                    if (!LaunchFeatures.mailbox) return@mailComposable LaunchCutPlaceholder("Mailbox", navController)
                    // Launch cut #8 (Mail extras): hidden for the first launch.
                    if (!LaunchFeatures.mailExtras) return@mailComposable LaunchCutPlaceholder("Letters", navController)
                    CeremonialMailOpenScreen(
                        onBack = { navController.popBackStack() },
                        // Reply: the letter form with the letter's sender chosen.
                        onWriteBack = { to ->
                            navController.navigate(ChildRoutes.ceremonialMailTo(to.userId, to.name))
                        },
                    )
                }
                composable(ChildRoutes.AUDIENCE_PROFILE) {
                    // Launch cut #1 (Beacon): hidden for the first launch.
                    if (!LaunchFeatures.beacon) return@composable LaunchCutPlaceholder("Your audience", navController)
                    val audienceViewModel: AudienceProfileViewModel = hiltViewModel()
                    AudienceProfileScreen(
                        onBack = { navController.popBackStack() },
                        // Followers are membership pseudonyms with no profile of
                        // their own; "Your audience" holds the per-member actions.
                        onOpenFollower = {
                            navController.navigate(ChildRoutes.CREATOR_AUDIENCE_MEMBERS)
                        },
                        onOpenThread = {
                            navController.navigate(ChildRoutes.CREATOR_INBOX)
                        },
                        onOpenBroadcast = { card, tiers ->
                            audienceViewModel.cacheBroadcastSeed(card, tiers)
                            navController.navigate(ChildRoutes.broadcastDetail(card.id))
                        },
                        onOpenSetup = {
                            // This CTA only shows without a Beacon, and payments need
                            // one: open Beacon creation, as web's setup starts there.
                            navController.navigate(ChildRoutes.editPersona(EDIT_PERSONA_CREATE_ARG))
                        },
                        onOpenCreatorInbox = {
                            navController.navigate(ChildRoutes.CREATOR_INBOX)
                        },
                        onComposeBroadcast = { personaId ->
                            navController.navigate(ChildRoutes.composeBroadcast(personaId))
                        },
                        onOpenEditPersona = {
                            // The editor resolves the signed-in user's Beacon from
                            // GET /api/personas/me, so the arg is advisory only.
                            navController.navigate(ChildRoutes.editPersona(EDIT_PERSONA_CREATE_ARG))
                        },
                        onOpenBeacons = {
                            navController.navigate(ChildRoutes.BEACONS_FEED)
                        },
                        onOpenFollowing = {
                            navController.navigate(ChildRoutes.FOLLOWING)
                        },
                        onOpenMembers = {
                            navController.navigate(ChildRoutes.CREATOR_AUDIENCE_MEMBERS)
                        },
                        viewModel = audienceViewModel,
                    )
                }
                composable(ChildRoutes.CREATOR_AUDIENCE_MEMBERS) {
                    // Launch cut #1 (Beacon): hidden for the first launch.
                    if (!LaunchFeatures.beacon) return@composable LaunchCutPlaceholder("Your audience", navController)
                    YourAudienceScreen(onBack = { navController.popBackStack() })
                }
                composable(
                    ChildRoutes.BROADCAST_DETAIL,
                    arguments = listOf(navArgument(BROADCAST_DETAIL_ID_KEY) { type = NavType.StringType }),
                ) {
                    // Launch cut #1 (Beacon): hidden for the first launch.
                    if (!LaunchFeatures.beacon) return@composable LaunchCutPlaceholder("Beacon updates", navController)
                    BroadcastDetailScreen(
                        onBack = { navController.popBackStack() },
                        onOverflow = {},
                        onReply = { navController.navigate(ChildRoutes.CREATOR_INBOX) },
                        onBoost = null,
                        onPin = null,
                    )
                }
                composable(ChildRoutes.CREATOR_INBOX) {
                    // Launch cut #1/#2 (Beacon + Personas): hidden for the first launch.
                    if (!(LaunchFeatures.beacon && LaunchFeatures.personas)) {
                        return@composable LaunchCutPlaceholder("Creator inbox", navController)
                    }
                    CreatorInboxScreen(
                        onBack = { navController.popBackStack() },
                        onOpenThread = { row ->
                            // The row id IS the PersonaDmThread id — persona DMs
                            // carry no counterparty user id to fall back to.
                            navController.navigate(
                                ChildRoutes.personaDmThread(row.personaId, row.id),
                            )
                        },
                        // "Send a broadcast · Compose" opens the composer for the inbox's
                        // Beacon (as on iOS); without a Beacon, the audience profile sets one up.
                        onOpenBroadcast = { personaId ->
                            if (personaId.isNotEmpty()) {
                                navController.navigate(ChildRoutes.composeBroadcast(personaId))
                            } else {
                                navController.navigate(ChildRoutes.AUDIENCE_PROFILE)
                            }
                        },
                        // No native DM-policy editor exists; the Beacon (tiers, messaging)
                        // is set up and managed from the audience profile.
                        onOpenSettings = { navController.navigate(ChildRoutes.AUDIENCE_PROFILE) },
                    )
                }
                composable(
                    route = ChildRoutes.PERSONA_DM_THREAD,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.PERSONA_DM_PERSONA_ID_KEY) { type = NavType.StringType },
                            navArgument(ChildRoutes.PERSONA_DM_THREAD_ID_KEY) { type = NavType.StringType },
                        ),
                ) {
                    // Launch cut #1/#2 (Beacon + Personas): hidden for the first launch.
                    if (!(LaunchFeatures.beacon && LaunchFeatures.personas)) {
                        return@composable LaunchCutPlaceholder("Beacon messages", navController)
                    }
                    PersonaDmThreadScreen(onBack = { navController.popBackStack() })
                }
                composable(
                    route = ChildRoutes.FAN_INBOX,
                    arguments =
                        listOf(navArgument(ChildRoutes.FAN_INBOX_PERSONA_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    // Launch cut #1/#2 (Beacon + Personas): hidden for the first launch.
                    if (!(LaunchFeatures.beacon && LaunchFeatures.personas)) {
                        return@composable LaunchCutPlaceholder("Beacon messages", navController)
                    }
                    val personaId = entry.arguments?.getString(ChildRoutes.FAN_INBOX_PERSONA_ID_KEY).orEmpty()
                    FanInboxScreen(
                        onBack = { navController.popBackStack() },
                        onChangeTier = { navController.popBackStack() },
                        onOpenThread = { threadId ->
                            // Replace the resolver so Back lands on the
                            // membership screen, not on this screen again.
                            navController.navigate(ChildRoutes.personaDmThread(personaId, threadId)) {
                                popUpTo(ChildRoutes.FAN_INBOX) { inclusive = true }
                            }
                        },
                    )
                }
                composable(ChildRoutes.IDENTITY_CENTER) {
                    // Launch cut #2 (Personas): hidden for the first launch.
                    if (!LaunchFeatures.personas) return@composable LaunchCutPlaceholder("Identity Center", navController)
                    IdentityCenterScreen(
                        onBack = { navController.popBackStack() },
                        onOpenIdentity = { card ->
                            when (card.kind) {
                                IdentityKind.PublicProfile ->
                                    navController.navigate(ChildRoutes.AUDIENCE_PROFILE)
                                // The Local profile is edited in Edit profile; the
                                // account-level Personal identity lives in Settings.
                                IdentityKind.Local ->
                                    navController.navigate(ChildRoutes.EDIT_PROFILE)
                                IdentityKind.Personal ->
                                    navController.navigate(ChildRoutes.MENU)
                                IdentityKind.Professional ->
                                    navController.navigate(ChildRoutes.PROFESSIONAL_PROFILE)
                            }
                        },
                        onOpenRow = { rowId ->
                            when (rowId) {
                                "blockedPersonal" -> navController.navigate(ChildRoutes.SETTINGS_BLOCKED_USERS)
                                "homes" -> navController.navigate(ChildRoutes.MY_HOMES)
                                "businessProfiles" -> navController.navigate(ChildRoutes.MY_BUSINESSES)
                                "dataExport" -> navController.navigate(ChildRoutes.SETTINGS_DATA_EXPORT)
                            }
                        },
                        onOpenViewAs = { navController.navigate(ChildRoutes.VIEW_AS) },
                    )
                }
                mailComposable(navController, ChildRoutes.MAILBOX_SEARCH) {
                    if (!LaunchFeatures.mailbox) return@mailComposable LaunchCutPlaceholder("Mailbox", navController)
                    MailboxSearchScreen(
                        onOpenMail = { mailId ->
                            navController.navigate(ChildRoutes.mailboxItemDetail(mailId))
                        },
                        onCancel = { navController.popBackStack() },
                    )
                }
                composable(ChildRoutes.SUPPORT_TRAINS) {
                    SupportTrainsScreen(
                        onBack = { navController.popBackStack() },
                        onOpenTrain = { trainId ->
                            navController.navigate(ChildRoutes.supportTrainDetail(trainId))
                        },
                        onStartTrain = {
                            navController.navigate(ChildRoutes.START_SUPPORT_TRAIN)
                        },
                        onSearch = {
                            navController.navigate(ChildRoutes.SUPPORT_TRAINS_SEARCH)
                        },
                    )
                }
                composable(ChildRoutes.SUPPORT_TRAINS_SEARCH) {
                    SupportTrainsSearchScreen(
                        onOpenTrain = { trainId ->
                            navController.navigate(ChildRoutes.supportTrainDetail(trainId))
                        },
                        onCancel = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.START_SUPPORT_TRAIN_ROUTE,
                    arguments = listOf(optionalStringNavArg(ChildRoutes.START_SUPPORT_TRAIN_STORY_KEY)),
                ) { entry ->
                    StartSupportTrainWizardScreen(
                        initialStory = entry.arguments?.getString(ChildRoutes.START_SUPPORT_TRAIN_STORY_KEY),
                        onDismiss = { navController.popBackStack() },
                        onOpenTrain = { trainId ->
                            // A10.9 (P3.1) — After publish we land on the
                            // participant detail; the organizer who just
                            // launched it reaches the review queue via
                            // the dock overflow on the detail screen.
                            navController.popBackStack()
                            navController.navigate(ChildRoutes.supportTrainDetail(trainId))
                        },
                    )
                }
                composable(
                    route = ChildRoutes.SUPPORT_TRAIN_DETAIL,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.SUPPORT_TRAIN_DETAIL_ID_KEY) {
                                type = NavType.StringType
                            },
                        ),
                ) { entry ->
                    val trainId = entry.arguments?.getString(ChildRoutes.SUPPORT_TRAIN_DETAIL_ID_KEY).orEmpty()
                    SupportTrainDetailScreen(
                        actions =
                            SupportTrainDetailActions(
                                onBack = { navController.popBackStack() },
                                onOpenManage = {
                                    // P4.3 / A13.13 — A10.9 dock-overflow lands
                                    // on the organizer Manage Train surface (was
                                    // wired to review-signups as a stub before
                                    // A13.13 shipped).
                                    navController.navigate(ChildRoutes.manageTrain(trainId))
                                },
                                onShare = {
                                    appContext.shareText(
                                        "Join my support train on Pantopus — ${InviteLinks.supportTrainUrl(trainId)}",
                                        "Share train",
                                    )
                                },
                                // The screen opens its own reserve sheet; pushing a
                                // placeholder here covered it (C-16).
                                onSignUp = {},
                                // A helper edits their own signup (B1). Send a card and
                                // Join as backup have no backend route yet, so they stay
                                // unwired and hidden.
                                onEditSlot = { row ->
                                    row.reservationId?.let { navController.navigate(ChildRoutes.editSignup(trainId, it)) }
                                },
                                onMessageHost = { host ->
                                    navController.navigate(
                                        ChildRoutes.chatConversationFromPicker(
                                            userId = host.organizerUserId.orEmpty(),
                                            displayName = host.organizerDisplayName,
                                            initials = host.organizerInitials,
                                            verified = false,
                                            locality = null,
                                        ),
                                    )
                                },
                                onOpenProfile = { userId -> navController.navigate(ChildRoutes.publicProfile(userId)) },
                                // The train's group chat opens under the train's title.
                                onOpenChat = { roomId, title ->
                                    val initials = title.split(" ").take(2).mapNotNull { it.firstOrNull()?.uppercase() }
                                    navController.navigate(
                                        ChildRoutes.chatConversationRoom(
                                            roomId = roomId,
                                            displayName = title,
                                            initials = initials.joinToString(""),
                                            verified = false,
                                        ),
                                    )
                                },
                            ),
                    )
                }
                composable(
                    route = ChildRoutes.EDIT_SIGNUP,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.EDIT_SIGNUP_TRAIN_ID_KEY) {
                                type = NavType.StringType
                            },
                            navArgument(ChildRoutes.EDIT_SIGNUP_ID_KEY) {
                                type = NavType.StringType
                            },
                        ),
                ) {
                    EditSignupFormScreen(
                        onClose = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.MANAGE_TRAIN,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.MANAGE_TRAIN_ID_KEY) {
                                type = NavType.StringType
                            },
                        ),
                ) { entry ->
                    val trainId = entry.arguments?.getString(ChildRoutes.MANAGE_TRAIN_ID_KEY).orEmpty()
                    ManageTrainScreen(
                        onBack = { navController.popBackStack() },
                        // The deleted train's detail underneath could only show
                        // "not found", so a delete leaves it too.
                        onDeleted = {
                            val below = navController.previousBackStackEntry
                            navController.popBackStack()
                            if (below?.destination?.route == ChildRoutes.SUPPORT_TRAIN_DETAIL &&
                                below.arguments?.getString(ChildRoutes.SUPPORT_TRAIN_DETAIL_ID_KEY) == trainId
                            ) {
                                navController.popBackStack()
                            }
                        },
                        // Someone who isn't an organizer gets the train's own page, as on the web.
                        onNotOrganizer = {
                            val below = navController.previousBackStackEntry
                            navController.popBackStack()
                            if (below?.destination?.route != ChildRoutes.SUPPORT_TRAIN_DETAIL ||
                                below.arguments?.getString(ChildRoutes.SUPPORT_TRAIN_DETAIL_ID_KEY) != trainId
                            ) {
                                navController.navigate(ChildRoutes.supportTrainDetail(trainId))
                            }
                        },
                        // Invite shares the train, as the detail's Share does.
                        // Analytics and Edit dates have no backend / native
                        // editor yet, so they aren't wired and their rows are
                        // hidden.
                        onInviteHelpers = { trainId ->
                            appContext.shareText(
                                "Join my support train on Pantopus — ${InviteLinks.supportTrainUrl(trainId)}",
                                "Share train",
                            )
                        },
                    )
                }
                composable(ChildRoutes.REVIEW_CLAIMS) {
                    ReviewClaimsScreen(
                        onBack = { navController.popBackStack() },
                        onOpenClaim = { claimId ->
                            navController.navigate(ChildRoutes.reviewClaimDetail(claimId))
                        },
                    )
                }
                composable(
                    route = ChildRoutes.REVIEW_CLAIM_DETAIL,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.REVIEW_CLAIM_DETAIL_ID_KEY) {
                                type = NavType.StringType
                            },
                        ),
                ) {
                    // VM reads `claimId` from SavedStateHandle via the
                    // `CLAIM_ID_KEY` constant, which mirrors
                    // `REVIEW_CLAIM_DETAIL_ID_KEY` above.
                    ReviewClaimDetailScreen(
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.PLACEHOLDER,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.PLACEHOLDER_LABEL_KEY) {
                                type = NavType.StringType
                                defaultValue = "This"
                            },
                        ),
                ) { entry ->
                    val label = entry.arguments?.getString(ChildRoutes.PLACEHOLDER_LABEL_KEY) ?: "This"
                    NotYetAvailableView(
                        tabName = label,
                        icon = PantopusIcon.Info,
                        onBack = { navController.popBackStack() },
                    )
                }
                // ---- Wave A bootstrap placeholders. Swap each body for the real
                // screen when the matching A.x screen ships. ----
                composable(
                    ChildRoutes.TODAY_DETAIL,
                    arguments =
                        listOf(
                            navArgument("briefingDeliveryId") {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument("briefingKind") {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                        ),
                ) {
                    TodayDetailScreen(
                        onBack = { navController.popBackStack() },
                        onShare = { text -> appContext.shareText(text, "Share today's briefing") },
                        // More opens the app menu, as on iOS; Manage opens the briefing and alert settings.
                        onMore = { navController.navigate(ChildRoutes.MENU) },
                        onManage = { navController.navigate(ChildRoutes.SETTINGS_NOTIFICATIONS) },
                    )
                }
                listOf(ChildRoutes.WALLET, ChildRoutes.WALLET_ASK).forEach { route ->
                    composable(route) { entry ->
                        // Withdraw + payout setup (Block 3C) are handled inside
                        // WalletScreen via WalletViewModel (Stripe Connect onboarding /
                        // dashboard / withdraw); only navigation stays as callbacks.
                        WalletScreen(
                            onBack = { navController.popBackStack() },
                            onOpenHistory = { navController.navigate(ChildRoutes.WALLET_ACTIVITY) },
                            onOpenTaxDocs = {
                                navController.navigate(ChildRoutes.placeholder("Tax documents"))
                            },
                            onSeeAllActivity = { navController.navigate(ChildRoutes.WALLET_ACTIVITY) },
                            onOpenInvoices = { navController.navigate(ChildRoutes.RECEIVED_INVOICES) },
                            onCreateBusiness = { navController.navigate(ChildRoutes.CREATE_BUSINESS) },
                            // Pay & Wallet (nav simplification spec 2.3): paying or asking a person is done in your chat with
                            // them, so both start by picking the person; To pay is the list of what you owe.
                            top = {
                                LifecycleResumeEffect(Unit) {
                                    navSimple.readBills()
                                    onPauseOrDispose { }
                                }
                                PayWalletActions(
                                    toPayCount = toPayCount,
                                    opening = entry.arguments?.getString(ChildRoutes.WALLET_ASK_KEY),
                                    bills = navSimple.owed.collectAsStateWithLifecycle().value,
                                    routes =
                                        PayWalletActionRoutes(
                                            onPay = { navController.navigate(ChildRoutes.newMessageMoney("pay")) },
                                            // "A business": the Order, book & shop doorway, where each business's page takes payment.
                                            onPayBusiness = { navController.navigate(ChildRoutes.ORDER_BOOK_SHOP) },
                                            onRequest = { navController.navigate(ChildRoutes.newMessageMoney("request")) },
                                            onOpenToPay = { navController.navigate(ChildRoutes.RECEIVED_INVOICES) },
                                            onOpenBill = { navController.navigate(ChildRoutes.invoiceDetail(it)) },
                                        ),
                                )
                            },
                            underBalance = {
                                WalletMoneySummary(
                                    onOpen = { navController.openInsightAction(it) },
                                    opens = { insightRoute(it) != null },
                                    modifier = Modifier.padding(top = Spacing.s3),
                                )
                                PayWalletLinks(
                                    onPaymentMethods = { navController.navigate(ChildRoutes.SETTINGS_PAYMENTS) },
                                    onReceipts = { navController.navigate(ChildRoutes.myOrders(ActivitySegment.Receipts)) },
                                )
                            },
                        )
                    }
                }
                composable(
                    route = ChildRoutes.INSIGHTS,
                    arguments = listOf(navArgument(InsightsViewModel.PATH_KEY) { type = NavType.StringType }),
                ) { entry ->
                    val isMoney = entry.arguments?.getString(InsightsViewModel.PATH_KEY).orEmpty().startsWith("money")
                    val screen: @Composable () -> Unit = {
                        InsightsScreen(
                            onBack = { navController.popBackStack() },
                            onOpen = { navController.openInsightAction(it) },
                            opens = { insightRoute(it) != null },
                        )
                    }
                    if (isMoney) {
                        SecureScreenEffect()
                        SensitiveScreenGuard(
                            reason = "Verify to access your Wallet",
                            onRejected = { navController.popBackStack() },
                            content = screen,
                        )
                    } else {
                        screen()
                    }
                }
                composable(ChildRoutes.WALLET_ACTIVITY) {
                    // Opened straight from a saved stack, this asks as Wallet does.
                    SensitiveScreenGuard(reason = "Verify to access your Wallet", onRejected = { navController.popBackStack() }) {
                        WalletActivityListScreen(onBack = { navController.popBackStack() })
                    }
                }
                composable(ChildRoutes.RECEIVED_INVOICES) {
                    ReceivedInvoicesScreen(
                        onOpenInvoice = { invoiceId -> navController.navigate(ChildRoutes.invoiceDetail(invoiceId)) },
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.PROPERTY_DETAILS,
                    arguments =
                        listOf(navArgument(ChildRoutes.PROPERTY_DETAILS_HOME_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    val homeId = entry.arguments?.getString(ChildRoutes.PROPERTY_DETAILS_HOME_ID_KEY).orEmpty()
                    PropertyDetailsScreen(
                        onBack = { navController.popBackStack() },
                        onRequestCorrection = {
                            navController.navigate(ChildRoutes.propertyCorrection(homeId))
                        },
                    )
                }
                composable(
                    route = ChildRoutes.ADD_GUEST,
                    arguments = listOf(navArgument(ADD_GUEST_HOME_ID_KEY) { type = NavType.StringType }),
                ) {
                    AddGuestFormScreen(
                        onClose = { navController.popBackStack() },
                        onSent = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.GUEST_PASSES,
                    arguments = listOf(navArgument(GUEST_PASSES_HOME_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    // A13.6 — Guest-pass manager. The FAB pushes the Add
                    // Guest form; popping back re-fetches so the new pass
                    // appears.
                    val homeId = entry.arguments?.getString(GUEST_PASSES_HOME_ID_KEY).orEmpty()
                    GuestPassesListScreen(
                        onBack = { navController.popBackStack() },
                        onAddGuest = { navController.navigate(ChildRoutes.addGuest(homeId)) },
                    )
                }
                composable(
                    route = ChildRoutes.TRANSFER_OWNERSHIP,
                    arguments = listOf(navArgument(TRANSFER_HOME_ID_KEY) { type = NavType.StringType }),
                ) {
                    TransferOwnershipScreen(
                        onBack = { navController.popBackStack() },
                        onHandedOver = {
                            if (!navController.popBackStack(ChildRoutes.HOME_OWNERS, inclusive = true)) navController.popBackStack()
                        },
                    )
                }
                composable(
                    route = ChildRoutes.TASKS_MAP,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.TASKS_MAP_CATEGORY_KEY) {
                                type = NavType.StringType
                                defaultValue = GigsCategory.All.key
                            },
                        ),
                ) {
                    // Launch cut #4 (Open Gigs): hidden for the first launch.
                    if (!LaunchFeatures.openGigs) return@composable LaunchCutPlaceholder("Tasks map", navController)
                    TasksMapScreen(
                        onOpenTask = { taskId -> navController.navigate(ChildRoutes.gigDetail(taskId)) },
                        onCompose = { category -> navController.navigate(ChildRoutes.composeGig(category.key)) },
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.EXPLORE_ROUTE,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.EXPLORE_LAT_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                            navArgument(ChildRoutes.EXPLORE_LNG_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                            navArgument(ChildRoutes.EXPLORE_LABEL_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                        ),
                ) { entry ->
                    val latitude = entry.arguments?.getString(ChildRoutes.EXPLORE_LAT_KEY)?.toDoubleOrNull()
                    val longitude = entry.arguments?.getString(ChildRoutes.EXPLORE_LNG_KEY)?.toDoubleOrNull()
                    val focus =
                        if (latitude != null && longitude != null) {
                            ExploreMapFocus(
                                latitude = latitude,
                                longitude = longitude,
                                label = entry.arguments?.getString(ChildRoutes.EXPLORE_LABEL_KEY).orEmpty(),
                            )
                        } else {
                            null
                        }
                    ExploreMapScreen(
                        focus = focus,
                        onOpenEntity = { entity: ExploreEntity ->
                            when (entity.kind) {
                                ExploreKind.Task -> navController.navigate(ChildRoutes.gigDetail(entity.id))
                                ExploreKind.Item -> navController.navigate(ChildRoutes.listingDetail(entity.id))
                                ExploreKind.Post -> navController.navigate(ChildRoutes.pulsePost(entity.id))
                                ExploreKind.Spot -> navController.navigate(ChildRoutes.businessProfile(entity.id))
                                // `homes` markers are neighborhood addresses,
                                // not homes the viewer owns — the backend has
                                // no viewer-facing detail route for someone
                                // else's home, so the tap selects the pin and
                                // the rail card carries the address.
                                ExploreKind.Home -> Unit
                            }
                        },
                        onOpenSaved = { navController.navigate(ChildRoutes.SAVED_PLACES) },
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.SAVED_ROUTE,
                    arguments =
                        listOf(
                            navArgument(SavedViewModel.CATEGORY_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                        ),
                ) {
                    SavedScreen(onBack = { navController.popBackStack() }, onOpen = { navController.openSaved(it) })
                }
                composable(ChildRoutes.SAVED_PLACES) {
                    SavedPlacesScreen(
                        onBack = { navController.popBackStack() },
                        onSavePlace = { navController.navigate(ChildRoutes.SAVE_PLACE) },
                        onOpenMap = { latitude, longitude, label ->
                            navController.navigate(ChildRoutes.explore(latitude, longitude, label)) {
                                popUpTo(ChildRoutes.SAVED_PLACES) { inclusive = true }
                                launchSingleTop = true
                            }
                        },
                    )
                }
                composable(ChildRoutes.SAVE_PLACE) {
                    var confirming by rememberSaveable { mutableStateOf(false) }
                    if (!confirming) {
                        PlaceLaunchScreen(
                            onSignIn = { navController.popBackStack() },
                            onCreateAccount = { navController.popBackStack() },
                            onSavePreview = { confirming = true },
                            onSetUpHome = { address -> navController.navigate(ChildRoutes.addHomeAt(address)) },
                        )
                    } else {
                        // Its own host: the arrival step for the preview just kept, over this lookup only.
                        val arrivalVm: HomeTabHostViewModel = hiltViewModel()
                        val closeArrival = {
                            if (!arrivalVm.arrival.value.isSaving) {
                                arrivalVm.finish()
                                navController.popBackStack()
                            }
                        }
                        PlaceArrivalStep(
                            host = arrivalVm,
                            onClose = closeArrival,
                            onToday = {
                                arrivalVm.finish()
                                // The lookup opens over Saved places, or over Place itself.
                                if (!navController.popBackStack(ChildRoutes.SAVED_PLACES, inclusive = true)) navController.popBackStack()
                                navController.navigateToRootTab(PantopusRoute.Today, restoreState = false)
                            },
                            onSavedPlaces = {
                                closeArrival()
                                if (!arrivalVm.arrival.value.isSaving &&
                                    navController.currentDestination?.route != ChildRoutes.SAVED_PLACES
                                ) {
                                    navController.navigate(ChildRoutes.SAVED_PLACES)
                                }
                            },
                            onSetUpHome = { address ->
                                closeArrival()
                                navController.navigate(ChildRoutes.addHomeAt(address))
                            },
                        )
                    }
                }
                composable(ChildRoutes.MAILBOX_ROOT) {
                    if (!LaunchFeatures.mailbox) return@composable LaunchCutPlaceholder("Mailbox", navController)
                    // The Mailbox is the Mail tab's top screen (the Mail tab, 2026-10-27): this old route (saved
                    // state, a stale entry) gives way to the tab instead of showing a second Mailbox over another tab.
                    // It leaves first, so no tab's saved screens keep it.
                    LaunchedEffect(Unit) {
                        navController.popBackStack(ChildRoutes.MAILBOX_ROOT, inclusive = true)
                        navController.openTabRoot(PantopusRoute.Mail)
                    }
                }
                mailComposable(navController, ChildRoutes.MAILBOX_PARTY) {
                    if (!LaunchFeatures.mailbox) return@mailComposable LaunchCutPlaceholder("Mailbox", navController)
                    // Launch cut #8 (Mail extras): hidden for the first launch.
                    if (!LaunchFeatures.mailExtras) return@mailComposable LaunchCutPlaceholder("Mail party", navController)
                    MailPartyScreen(
                        onBack = { navController.popBackStack() },
                        // Declining a party opens the item solo — the same
                        // mail detail the drawer rows push.
                        onOpenMail = { mailId ->
                            navController.navigate(ChildRoutes.mailboxItemDetail(mailId))
                        },
                    )
                }
                mailComposable(navController, ChildRoutes.MAILBOX_COMMUNITY) {
                    if (!LaunchFeatures.mailbox) return@mailComposable LaunchCutPlaceholder("Mailbox", navController)
                    // Launch cut #8 (Mail extras): hidden for the first launch.
                    if (!LaunchFeatures.mailExtras) return@mailComposable LaunchCutPlaceholder("Community mail", navController)
                    CommunityMailScreen(onBack = { navController.popBackStack() })
                }
                mailComposable(navController, ChildRoutes.MAILBOX_HOME_RECORDS) {
                    if (!LaunchFeatures.mailbox) return@mailComposable LaunchCutPlaceholder("Mailbox", navController)
                    HomeRecordsScreen(
                        onBack = { navController.popBackStack() },
                        onOpenMail = { mailId ->
                            navController.navigate(ChildRoutes.mailboxItemDetail(mailId))
                        },
                    )
                }
                mailComposable(navController, ChildRoutes.MAILBOX_MAP) {
                    if (!LaunchFeatures.mailbox) return@mailComposable LaunchCutPlaceholder("Mailbox", navController)
                    MailboxMapScreen(onBack = { navController.popBackStack() })
                }
                mailComposable(
                    navController,
                    route = ChildRoutes.MAILBOX_VACATION_PAGE,
                    arguments =
                        listOf(
                            navArgument(VACATION_AWAY_KEY) {
                                type = NavType.BoolType
                                defaultValue = false
                            },
                        ),
                ) { entry ->
                    if (!LaunchFeatures.mailbox) return@mailComposable LaunchCutPlaceholder("Mailbox", navController)
                    VacationHoldScreen(
                        onBack = { navController.popBackStack() },
                        onSeeHome = takenCare.onSeeHome,
                        forAway = entry.arguments?.getBoolean(VACATION_AWAY_KEY) == true,
                    )
                }
                mailComposable(
                    navController,
                    route = ChildRoutes.MAIL_DAY,
                    arguments = listOf(navArgument(MAIL_DAY_VARIANT_KEY) { type = NavType.StringType }),
                ) {
                    if (!LaunchFeatures.mailbox) return@mailComposable LaunchCutPlaceholder("Mailbox", navController)
                    // No scanner, Mail Day history or setup flow exists yet, so
                    // Mail Day hides those controls instead of offering dead taps.
                    MailDayScreen(onClose = { navController.popBackStack() })
                }
                // ---- Batch 2 (B1.6) routing seam. Swap each body for the real
                // screen when the matching A.x screen ships. ----
                mailComposable(navController, ChildRoutes.STAMPS) {
                    if (!LaunchFeatures.mailbox) return@mailComposable LaunchCutPlaceholder("Mailbox", navController)
                    StampsScreen(onBack = { navController.popBackStack() })
                }
                mailComposable(
                    navController,
                    route = ChildRoutes.MAIL_TASK,
                    arguments = listOf(navArgument(ChildRoutes.MAIL_TASK_ID_KEY) { type = NavType.StringType }),
                ) {
                    if (!LaunchFeatures.mailbox) return@mailComposable LaunchCutPlaceholder("Mailbox", navController)
                    // A17.12 — Mail-derived task detail. Source-mail + next-up
                    // taps push the originating mail item onto this same stack.
                    MailTaskScreen(
                        onBack = { navController.popBackStack() },
                        onOpenMail = { mailId ->
                            navController.navigate(ChildRoutes.mailboxItemDetail(mailId))
                        },
                    )
                }
                mailComposable(
                    navController,
                    route = ChildRoutes.MAIL_TASK_LIST,
                    arguments =
                        listOf(
                            navArgument(MAIL_TASK_LIST_MAIL_ID_KEY) {
                                type = NavType.StringType
                                defaultValue = MAIL_TASK_LIST_NONE
                            },
                            navArgument(MAIL_TASK_LIST_SUBJECT_KEY) {
                                type = NavType.StringType
                                defaultValue = MAIL_TASK_LIST_NONE
                            },
                            navArgument(MAIL_TASK_LIST_SENDER_KEY) {
                                type = NavType.StringType
                                defaultValue = MAIL_TASK_LIST_NONE
                            },
                        ),
                ) {
                    if (!LaunchFeatures.mailbox) return@mailComposable LaunchCutPlaceholder("Mailbox", navController)
                    // A17.12 (list) — every mail-linked task, plus the
                    // create-from-mail form when the route carries a mail id.
                    MailTaskListScreen(
                        onBack = { navController.popBackStack() },
                        onOpenTask = { taskId -> navController.navigate(ChildRoutes.mailTask(taskId)) },
                        onPostAsNeighborTask = { sourceMailId ->
                            // A17.8 — RN's "Post as Neighbor Task Instead"
                            // (`mailbox/tasks.tsx:236`) always escalates in
                            // post-delivery mode.
                            navController.navigate(
                                ChildRoutes.packageGig(mailId = sourceMailId, isPreDelivery = false),
                            )
                        },
                    )
                }
                mailComposable(
                    navController,
                    route = ChildRoutes.TRANSLATION,
                    arguments = listOf(navArgument(ChildRoutes.TRANSLATION_MAIL_ID_KEY) { type = NavType.StringType }),
                ) {
                    if (!LaunchFeatures.mailbox) return@mailComposable LaunchCutPlaceholder("Mailbox", navController)
                    // Launch cut #8 (Mail extras): hidden for the first launch.
                    if (!LaunchFeatures.mailExtras) return@mailComposable LaunchCutPlaceholder("Mail translation", navController)
                    MailTranslationScreen(
                        onBack = { navController.popBackStack() },
                        onReply = { navController.navigate(ChildRoutes.placeholder("Reply in English")) },
                    )
                }
                mailComposable(
                    navController,
                    route = ChildRoutes.UNBOXING,
                    arguments =
                        listOf(
                            navArgument(UNBOXING_MAIL_ID_KEY) {
                                type = NavType.StringType
                                defaultValue = UNBOXING_MAIL_ID_NONE
                            },
                        ),
                ) {
                    if (!LaunchFeatures.mailbox) return@mailComposable LaunchCutPlaceholder("Mailbox", navController)
                    if (!LaunchFeatures.householdExtras) return@mailComposable LaunchCutPlaceholder("Package unboxing", navController)
                    // A17.14 — the capture flow loads the real `MailPackage` row for
                    // the routed mail id and every action writes to the p2 package
                    // routes. Without a mail id there is nothing to persist, and the
                    // screen says so rather than projecting a fixture.
                    UnboxingScreen(
                        onBack = { navController.popBackStack() },
                        onScanNext = { /* re-arms capture in-place — stays on this screen */ },
                        onOpenDrawer = { navController.navigate(ChildRoutes.MAILBOX_VAULT) },
                    )
                }
                mailComposable(
                    navController,
                    route = ChildRoutes.PACKAGE_GIG,
                    arguments =
                        listOf(
                            navArgument(PACKAGE_GIG_MAIL_ID_KEY) {
                                type = NavType.StringType
                                defaultValue = PACKAGE_GIG_MAIL_ID_NONE
                            },
                            navArgument(PACKAGE_GIG_MODE_KEY) {
                                type = NavType.StringType
                                defaultValue = PACKAGE_GIG_MODE_POST
                            },
                        ),
                ) {
                    if (!LaunchFeatures.mailbox) return@mailComposable LaunchCutPlaceholder("Mailbox", navController)
                    // Launch cut #4 (Open Gigs): hidden for the first launch.
                    if (!LaunchFeatures.openGigs) return@mailComposable LaunchCutPlaceholder("Ask for help nearby", navController)
                    // A17.8 → "Ask a Neighbor" — posts the package-help gig via
                    // `POST api/mailbox/v2/p2/package/:mailId/gig` and deep-links
                    // into the created gig, matching RN `mailbox/gig.tsx`.
                    PackageGigScreen(
                        onBack = { navController.popBackStack() },
                        onOpenGig = { gigId -> navController.navigate(ChildRoutes.gigDetail(gigId)) },
                    )
                }
                mailComposable(navController, ChildRoutes.EARN) {
                    if (!LaunchFeatures.mailbox) return@mailComposable LaunchCutPlaceholder("Mailbox", navController)
                    if (!LaunchFeatures.mailExtras) return@mailComposable LaunchCutPlaceholder("Earn", navController)
                    EarnScreen(
                        onBack = { navController.popBackStack() },
                        onHelp = { navController.navigate(ChildRoutes.SETTINGS_HELP) },
                        onCashOut = { navController.navigate(ChildRoutes.SETTINGS_PAYMENTS) },
                        onBrowseTasks = { navController.navigate(ChildRoutes.GIGS_FEED) },
                        onReferNeighbor = { navController.navigate(ChildRoutes.placeholder("Refer someone")) },
                        onOfferService = { navController.navigate(ChildRoutes.PROFESSIONAL_PROFILE) },
                        onManagePayout = { navController.navigate(ChildRoutes.SETTINGS_PAYMENTS) },
                        onAddBank = { navController.navigate(ChildRoutes.SETTINGS_PAYMENTS) },
                        onOpenTaxDocs = { navController.navigate(ChildRoutes.placeholder("Tax documents")) },
                    )
                }
                // Business Mode (nav simplification spec 3.2): each tab root, ☰ top-left, the existing screens inside.
                BusinessTab.entries.forEach { tab ->
                    composable(route = ChildRoutes.bizRoute(tab), arguments = bizNavArgs(tab)) { entry ->
                        val id = entry.arguments?.getString(ChildRoutes.BUSINESS_OWNER_ID_KEY).orEmpty()
                        BusinessModeTab(
                            navController = navController,
                            tab = tab,
                            entry = entry,
                            business = switcherState.businesses.firstOrNull { it.id == id },
                            access =
                                switcherState.contextAccess.takeIf {
                                    (switcherState.context as? NavigationDrawerContext.Business)?.id == id
                                },
                            accessFailed = switcherState.contextAccessFailed,
                            onRetryAccess = switcher::loadAccess,
                            pending = businessPending[id] ?: 0,
                            waiting = businessWaiting[id] ?: BusinessWaiting(),
                            onReadWaiting = { bookings, quotes -> navSimple.readWaiting(id, bookings, quotes) },
                            moments = momentsOn || pulseReinvented,
                            onOpenMenu = openMenu,
                            onOpenTab = { target, sub -> navController.openBizTab(id, target, sub) },
                        )
                    }
                }
                composable(
                    route = ChildRoutes.BUSINESS_OWNER,
                    arguments = listOf(navArgument(ChildRoutes.BUSINESS_OWNER_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    BusinessOwnerRoute(navController, entry.arguments?.getString(ChildRoutes.BUSINESS_OWNER_ID_KEY).orEmpty())
                }
                composable(
                    route = ChildRoutes.BUSINESS_OWNER_SECTION,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.BUSINESS_OWNER_ID_KEY) { type = NavType.StringType },
                            navArgument(ChildRoutes.BUSINESS_OWNER_SECTION_KEY) { type = NavType.StringType },
                        ),
                ) { entry ->
                    BusinessOwnerRoute(
                        navController,
                        entry.arguments?.getString(ChildRoutes.BUSINESS_OWNER_ID_KEY).orEmpty(),
                        section = OwnerSection.of(entry.arguments?.getString(ChildRoutes.BUSINESS_OWNER_SECTION_KEY)),
                    )
                }
                composable(route = PayRoutes.COUNTER, arguments = payNavArgs(PayRoutes.ARG_USERNAME)) {
                    PayCheckoutScreen(
                        onBack = { navController.popBackStack() },
                        onOpenChat = { chat -> navController.navigate(ChildRoutes.businessChat(chat)) },
                    )
                }
                composable(route = PayRoutes.LINK, arguments = payNavArgs(PayRoutes.ARG_TOKEN)) {
                    PayCheckoutScreen(
                        onBack = { navController.popBackStack() },
                        onOpenChat = { chat -> navController.navigate(ChildRoutes.businessChat(chat)) },
                    )
                }
                composable(
                    route = PayRoutes.CLAIM,
                    arguments = listOf(navArgument(PayRoutes.ARG_TOKEN) { type = NavType.StringType }),
                ) {
                    ClaimReceiptScreen(
                        onBack = { navController.popBackStack() },
                        onOpenLink = { link ->
                            navController.popBackStack()
                            DeepLinkRouter.handle(link)
                        },
                    )
                }
                // "Orders, bookings & rewards" (nav simplification spec 2.4): the side menu's one Activity row, the
                // Active now pill, and every old way into Orders & receipts, My Orders, My bookings and Rewards.
                composable(
                    route = ChildRoutes.MY_ORDERS_ROUTE,
                    arguments = listOf(optionalStringNavArg(ChildRoutes.MY_ORDERS_TAB_KEY)),
                ) { entry ->
                    ActivityHub(navController, ActivitySegment.of(entry.arguments?.getString(ChildRoutes.MY_ORDERS_TAB_KEY)), rewardsOn)
                }
                // Orders & receipts with all its filters, as it was: the hub's "All activity".
                composable(ChildRoutes.MY_ORDERS_ALL) {
                    MyOrdersScreen(
                        onBack = { navController.popBackStack() },
                        onOpenLink = { link -> DeepLinkRouter.handle(link) },
                        onOpenBooking = { token -> navController.navigate(SchedulingRoutes.manageBooking(token)) },
                        onOpenDispatch = { id -> navController.navigate(ChildRoutes.dispatch(id)) },
                        onOpenItem = { id -> navController.navigate(ChildRoutes.item(id)) },
                    )
                }
                // "What do you need?" (Track A 2A): the ask, then the request's own page in its place.
                composable(
                    route = ChildRoutes.DISPATCH_ASK,
                    arguments =
                        listOf(
                            optionalStringNavArg(DispatchAskViewModel.HOME_ID_KEY),
                            optionalStringNavArg(DispatchAskViewModel.PROMPT_KEY),
                        ),
                ) {
                    DispatchAskScreen(
                        onBack = { navController.popBackStack() },
                        onSent = { id ->
                            navController.navigate(ChildRoutes.dispatch(id)) {
                                popUpTo(ChildRoutes.DISPATCH_ASK) { inclusive = true }
                            }
                        },
                        onOpenLink = { link -> DeepLinkRouter.handle(link) },
                        onSell = { home -> navController.navigate(ChildRoutes.sellItem(home)) },
                        onLookFor = { home -> navController.navigate(ChildRoutes.want(home)) },
                        onPostAsk = { text -> navController.navigate(ChildRoutes.composePost(PulseIntent.All.key, prefillBody = text)) },
                        onPostTask =
                            { words: String -> navController.navigate(ChildRoutes.composeGigFrom(words)) }
                                .takeIf { LaunchFeatures.openGigs },
                        onVerifyHome = { navController.openTabRoot(PantopusRoute.Place) },
                    )
                }
                composable(
                    route = ChildRoutes.DISPATCH,
                    arguments =
                        listOf(
                            navArgument(DispatchViewModel.DISPATCH_ID_KEY) { type = NavType.StringType },
                            optionalStringNavArg(DispatchViewModel.BUSINESS_ID_KEY),
                        ),
                ) {
                    DispatchScreen(
                        onBack = { navController.popBackStack() },
                        // 2C: a link to an item opens the item's own page in this one's place.
                        onOpenItem = { id ->
                            navController.navigate(ChildRoutes.item(id)) { popUpTo(ChildRoutes.DISPATCH) { inclusive = true } }
                        },
                        onOpenCrewDay = { group, business -> navController.navigate(ChildRoutes.crewDay(group, business)) },
                        onEditProfile = { navController.navigate(ChildRoutes.EDIT_PROFILE) },
                        onOpenRoom = { roomId, name, asBusiness ->
                            navController.navigate(
                                ChildRoutes.chatConversationRoom(
                                    roomId = roomId,
                                    displayName = name,
                                    initials = initialsFromName(name),
                                    verified = false,
                                    asBusinessUserId = asBusiness,
                                ),
                            )
                        },
                    )
                }
                // Wave D: the person's pickup orders, one of them as its pass, and the business's queue.
                // My Orders (Wave D) lives in "Orders, bookings & rewards" now: its route and links open the hub on Orders.
                composable(ChildRoutes.PICKUP_ORDERS) {
                    ActivityHub(navController, ActivitySegment.Orders, rewardsOn)
                }
                composable(
                    route = ChildRoutes.ORDER_TRACKER,
                    arguments = listOf(navArgument(ORDER_TRACKER_ID_KEY) { type = NavType.StringType }),
                ) {
                    OrderTrackerScreen(
                        onBack = { navController.popBackStack() },
                        onOpenChat = businessActions.openChat,
                        onOpenBusiness = { navController.navigate(ChildRoutes.businessProfile(it)) },
                        onOpenBag = { navController.openBag(it) },
                        onWrite = { navController.navigate(ChildRoutes.feedbackAbout(it)) },
                        onOpenOrder = { navController.navigate(ChildRoutes.orderTracker(it)) },
                        onOpenTakenCare = { navController.navigate(ChildRoutes.SETTINGS_RULES) },
                    )
                }
                // Rewards (Wave 1) lives in "Orders, bookings & rewards" now: its route opens the hub on Rewards.
                composable(ChildRoutes.REWARDS) {
                    ActivityHub(navController, ActivitySegment.Rewards, rewardsOn)
                }
                composable(
                    route = ChildRoutes.BUSINESS_LOYALTY,
                    arguments = listOf(navArgument(BUSINESS_LOYALTY_ID_KEY) { type = NavType.StringType }),
                ) {
                    BusinessAccessGate(
                        title = "Punch card",
                        refusal = "You don't have permission to see this business's punch card.",
                        allows = { access ->
                            access.allows(BusinessPermission.CATALOG_VIEW) || access.allows(BusinessPermission.ORDERS_MANAGE)
                        },
                        onBack = { navController.popBackStack() },
                    ) { access ->
                        BusinessLoyaltyScreen(
                            onBack = { navController.popBackStack() },
                            canEdit = access.allows(BusinessPermission.CATALOG_MANAGE),
                        )
                    }
                }
                composable(
                    route = ChildRoutes.BUSINESS_ORDERS,
                    arguments =
                        listOf(
                            navArgument(BUSINESS_ORDERS_ID_KEY) { type = NavType.StringType },
                            optionalStringNavArg(BUSINESS_ORDERS_ORDER_KEY),
                        ),
                ) { entry ->
                    val businessId = entry.arguments?.getString(BUSINESS_ORDERS_ID_KEY).orEmpty()
                    BusinessAccessGate(
                        title = "Orders",
                        refusal = "You don't have permission to work this business's orders.",
                        allows = { access -> access.allows(BusinessPermission.ORDERS_MANAGE) },
                        onBack = { navController.popBackStack() },
                    ) { access ->
                        BusinessOrdersScreen(
                            onBack = { navController.popBackStack() },
                            onOpenPayments =
                                (
                                    {
                                        navController.navigate(
                                            ChildRoutes.businessPaymentsOwner(businessId),
                                        )
                                    }
                                ).takeIf { access.canOpenPayments },
                        )
                    }
                }
                composable(
                    route = ChildRoutes.BUSINESS_QUOTES,
                    arguments = listOf(navArgument(ChildRoutes.BUSINESS_OWNER_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    val businessId = entry.arguments?.getString(ChildRoutes.BUSINESS_OWNER_ID_KEY).orEmpty()
                    BusinessQuotesListScreen(
                        onBack = { navController.popBackStack() },
                        onOpenRequest = { id -> navController.navigate(ChildRoutes.dispatch(id, businessId)) },
                        onOpenLocal = { navController.navigate(it) },
                        onOpenRoom = { roomId, name ->
                            navController.navigate(
                                ChildRoutes.chatConversationRoom(
                                    roomId = roomId,
                                    displayName = name,
                                    initials = initialsFromName(name),
                                    verified = false,
                                    asBusinessUserId = businessId,
                                ),
                            )
                        },
                    )
                }
                composable(
                    route = ChildRoutes.BUSINESS_ACTIVITY,
                    arguments = listOf(navArgument(ChildRoutes.BUSINESS_OWNER_ID_KEY) { type = NavType.StringType }),
                ) {
                    BusinessActivityLogScreen(onBack = { navController.popBackStack() })
                }
                // Wave E: a business's mail campaigns (nothing leads here while `business_mail_campaigns` is off).
                composable(route = MailOffersRoutes.BUSINESS_MAIL_OFFERS, arguments = MailOffersRoutes.businessMailOffersArguments) {
                    val businessId = it.arguments?.getString(MailOffersRoutes.BUSINESS_ID_KEY).orEmpty()
                    // A link names no business: its tickets then say whose they are without it.
                    val businessName = it.arguments?.getString(MailOffersRoutes.BUSINESS_NAME_KEY).orEmpty().ifBlank { "Your business" }
                    BusinessAccessGate(
                        title = "Mail & Offers",
                        refusal = "You don't have permission to see this business's mail campaigns.",
                        allows = { access -> access.allows("ads.view") },
                        onBack = { navController.popBackStack() },
                    ) { access ->
                        MailOffersScreen(
                            businessName = businessName,
                            access = mailOffersAccess(access),
                            starts = it.arguments?.getString(MailOffersRoutes.STARTS_KEY),
                            onBack = { navController.popBackStack() },
                            onOpenCampaign = {
                                    campaignId ->
                                navController.navigate(MailOffersRoutes.businessCampaign(businessId, campaignId, businessName))
                            },
                            onOpenTotals = { navController.navigate(MailOffersRoutes.businessMailTotals(businessId, businessName)) },
                            onVerify = { navController.navigate(ChildRoutes.businessClaim(businessId)) },
                        )
                    }
                }
                composable(route = MailOffersRoutes.BUSINESS_MAIL_TOTALS, arguments = MailOffersRoutes.businessMailOffersArguments) {
                    val businessId = it.arguments?.getString(MailOffersRoutes.BUSINESS_ID_KEY).orEmpty()
                    val businessName = it.arguments?.getString(MailOffersRoutes.BUSINESS_NAME_KEY).orEmpty().ifBlank { "Your business" }
                    BusinessAccessGate(
                        title = "Totals",
                        refusal = "You don't have permission to see this business's mail campaigns.",
                        allows = { access -> access.allows("ads.view") },
                        onBack = { navController.popBackStack() },
                    ) { access ->
                        MailTotalsScreen(
                            businessName = businessName,
                            access = mailOffersAccess(access),
                            onBack = { navController.popBackStack() },
                            onOpenCampaign = { made ->
                                navController.navigate(MailOffersRoutes.businessCampaign(businessId, made, businessName))
                            },
                        )
                    }
                }
                composable(route = MailOffersRoutes.BUSINESS_CAMPAIGN, arguments = MailOffersRoutes.businessCampaignArguments) {
                    BusinessAccessGate(
                        title = "Campaign",
                        refusal = "You don't have permission to see this business's mail campaigns.",
                        allows = { access -> access.allows("ads.view") },
                        onBack = { navController.popBackStack() },
                    ) { access ->
                        val businessId = it.arguments?.getString(MailOffersRoutes.BUSINESS_ID_KEY).orEmpty()
                        val name = it.arguments?.getString(MailOffersRoutes.BUSINESS_NAME_KEY).orEmpty().ifBlank { "Your business" }
                        CampaignDashboardScreen(
                            businessName = name,
                            access = mailOffersAccess(access),
                            onBack = { navController.popBackStack() },
                            onOpenCampaign = { made -> navController.navigate(MailOffersRoutes.businessCampaign(businessId, made, name)) },
                            onOpenTotals = { navController.navigate(MailOffersRoutes.businessMailTotals(businessId, name)) },
                            onOpenPunchCard = { navController.navigate(ChildRoutes.businessLoyalty(businessId)) },
                        )
                    }
                }
                composable(
                    route = ChildRoutes.BUSINESS_TEAM,
                    arguments = listOf(navArgument(ChildRoutes.BUSINESS_OWNER_ID_KEY) { type = NavType.StringType }),
                ) {
                    BusinessTeamScreen(
                        onBack = { navController.popBackStack() },
                        onOpenProfile = { userId -> navController.navigate(ChildRoutes.publicProfile(userId)) },
                    )
                }
                composable(
                    route = ChildRoutes.BUSINESS_PAYMENTS_OWNER,
                    arguments = listOf(navArgument(ChildRoutes.BUSINESS_OWNER_ID_KEY) { type = NavType.StringType }),
                ) {
                    BusinessAccessGate(
                        title = "Payments",
                        refusal = "Only an owner can manage this business's payments.",
                        allows = { it.canOpenPayments },
                        onBack = { navController.popBackStack() },
                    ) { BusinessPaymentsScreen(onBack = { navController.popBackStack() }) }
                }
                composable(
                    route = ChildRoutes.BUSINESS_INVOICES_OWNER,
                    arguments = listOf(navArgument(ChildRoutes.BUSINESS_OWNER_ID_KEY) { type = NavType.StringType }),
                ) {
                    val businessId = it.arguments?.getString(ChildRoutes.BUSINESS_OWNER_ID_KEY).orEmpty()
                    BusinessAccessGate(
                        title = "Invoices",
                        refusal = "You don't have permission to see this business's invoices.",
                        allows = { access -> access.canOpenInvoices },
                        onBack = { navController.popBackStack() },
                    ) { access ->
                        BusinessInvoicesScreen(
                            onBack = { navController.popBackStack() },
                            canManage = access.allows(BusinessPermission.FINANCE_MANAGE),
                            canOpenPayouts = access.canOpenPayments,
                            onOpenPayouts = { navController.navigate(ChildRoutes.businessPaymentsOwner(businessId)) },
                        )
                    }
                }
                composable(
                    route = ChildRoutes.BUSINESS_MONEY,
                    arguments = listOf(navArgument(ChildRoutes.BUSINESS_OWNER_ID_KEY) { type = NavType.StringType }),
                ) {
                    val businessId = it.arguments?.getString(ChildRoutes.BUSINESS_OWNER_ID_KEY).orEmpty()
                    BusinessAccessGate(
                        title = "Money",
                        refusal = "You don't have permission to see this business's money.",
                        allows = { access -> access.canOpenMoney },
                        onBack = { navController.popBackStack() },
                        onRefused = BusinessPaymentWanted::clear,
                    ) { access ->
                        BusinessMoneyScreen(
                            canOpenPayouts = access.canOpenPayments,
                            onBack = { navController.popBackStack() },
                            onOpenInvoices = { navController.navigate(ChildRoutes.businessInvoicesOwner(businessId)) },
                            onOpenStatement = { navController.navigate(ChildRoutes.businessStatement(businessId)) },
                            onOpenCustomers = { navController.navigate(ChildRoutes.businessCustomers(businessId)) },
                            onOpenPayouts = { navController.navigate(ChildRoutes.businessPaymentsOwner(businessId)) },
                        )
                    }
                }
                composable(
                    route = ChildRoutes.BUSINESS_STATEMENT,
                    arguments = listOf(navArgument(ChildRoutes.BUSINESS_OWNER_ID_KEY) { type = NavType.StringType }),
                ) {
                    val businessId = it.arguments?.getString(ChildRoutes.BUSINESS_OWNER_ID_KEY).orEmpty()
                    BusinessAccessGate(
                        title = "Statement",
                        refusal = "You don't have permission to see this business's statement.",
                        allows = { access -> access.canOpenMoney },
                        onBack = { navController.popBackStack() },
                    ) {
                        BusinessStatementScreen(
                            onBack = { navController.popBackStack() },
                            onOpenNewCustomers = { navController.navigate(ChildRoutes.businessCustomers(businessId, filter = "new")) },
                        )
                    }
                }
                composable(
                    route = ChildRoutes.BUSINESS_CUSTOMERS,
                    arguments =
                        listOf(
                            navArgument(ChildRoutes.BUSINESS_OWNER_ID_KEY) { type = NavType.StringType },
                            navArgument(BUSINESS_CUSTOMERS_FILTER_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                        ),
                ) {
                    val businessId = it.arguments?.getString(ChildRoutes.BUSINESS_OWNER_ID_KEY).orEmpty()
                    // Wave F: insights.view opens it (owners, admins, editors); the server leaves out every dollar figure
                    // for someone without finance.view, so the money stays theirs alone.
                    BusinessAccessGate(
                        title = "People you know",
                        refusal = "You don't have permission to see this business's customers.",
                        allows = { access -> access.allows(BusinessPermission.INSIGHTS_VIEW) },
                        onBack = { navController.popBackStack() },
                    ) { access ->
                        BusinessCustomersScreen(
                            canOpenPayouts = access.canOpenPayments,
                            onBack = { navController.popBackStack() },
                            onOpenPayouts = { navController.navigate(ChildRoutes.businessPaymentsOwner(businessId)) },
                            // Wave F §4.2: insights.view and (inbox.reply, or an owner or admin); the server checks again.
                            canEditMeta =
                                access.allows(BusinessPermission.INSIGHTS_VIEW) &&
                                    (
                                        access.allows(BusinessPermission.INBOX_REPLY) ||
                                            access.isOwner ||
                                            access.roleBase == "admin"
                                    ),
                            canMessage = access.allows(BusinessPermission.INBOX_REPLY) || access.isOwner,
                            onOpenChat = { roomId, name ->
                                navController.navigate(
                                    ChildRoutes.chatConversationRoom(
                                        roomId = roomId,
                                        displayName = name,
                                        initials = initialsFromName(name),
                                        verified = false,
                                        asBusinessUserId = businessId,
                                    ),
                                )
                            },
                        )
                    }
                }
                composable(
                    route = ChildRoutes.BUSINESS_LEGAL,
                    arguments = listOf(navArgument(ChildRoutes.BUSINESS_OWNER_ID_KEY) { type = NavType.StringType }),
                ) {
                    BusinessAccessGate(
                        title = "Legal & verification",
                        refusal = "You don't have permission to see this business's legal details.",
                        allows = { it.canOpenLegal },
                        onBack = { navController.popBackStack() },
                    ) { access ->
                        BusinessLegalScreen(
                            onBack = { navController.popBackStack() },
                            canVerify = access.allows(BusinessPermission.PROFILE_EDIT),
                        )
                    }
                }
                composable(
                    route = ChildRoutes.BUSINESS_LOCATIONS,
                    arguments =
                        listOf(navArgument(BUSINESS_LOCATIONS_BUSINESS_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    val businessId = entry.arguments?.getString(BUSINESS_LOCATIONS_BUSINESS_ID_KEY).orEmpty()
                    BusinessLocationsScreen(
                        onBack = { navController.popBackStack() },
                        onOpenLocation = { id -> navController.navigate(ChildRoutes.businessLocationEditor(businessId, id)) },
                    )
                }
                composable(
                    route = ChildRoutes.BUSINESS_LOCATION_EDITOR,
                    arguments =
                        listOf(
                            navArgument(LOCATION_EDITOR_BUSINESS_ID_KEY) { type = NavType.StringType },
                            navArgument(LOCATION_EDITOR_LOCATION_ID_KEY) { type = NavType.StringType },
                        ),
                ) {
                    BusinessLocationEditorScreen(onBack = { navController.popBackStack() })
                }
                composable(
                    route = ChildRoutes.BUSINESS_CATALOG,
                    arguments =
                        listOf(
                            navArgument(BUSINESS_CATALOG_BUSINESS_ID_KEY) { type = NavType.StringType },
                            navArgument(ChildRoutes.BUSINESS_CATALOG_ITEM_KEY) {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                        ),
                ) { backStackEntry ->
                    val businessId = backStackEntry.arguments?.getString(BUSINESS_CATALOG_BUSINESS_ID_KEY).orEmpty()
                    BusinessCatalogScreen(
                        openItemId = backStackEntry.arguments?.getString(ChildRoutes.BUSINESS_CATALOG_ITEM_KEY),
                        onBack = { navController.popBackStack() },
                        onFixBooking = { fix -> navController.navigate(ChildRoutes.fixingBooking(businessId, fix)) },
                        onNavigate = { route -> navController.navigate(route) },
                    )
                }
                composable(
                    route = ChildRoutes.BUSINESS_INBOX,
                    arguments = listOf(navArgument(BUSINESS_INBOX_BUSINESS_ID_KEY) { type = NavType.StringType }),
                ) { backStackEntry ->
                    val businessId = backStackEntry.arguments?.getString(BUSINESS_INBOX_BUSINESS_ID_KEY).orEmpty()
                    BusinessInboxScreen(
                        onBack = { navController.popBackStack() },
                        onOpenRoom = { roomId, name, _ ->
                            navController.navigate(
                                ChildRoutes.chatConversationRoom(
                                    roomId = roomId,
                                    displayName = name,
                                    initials = initialsFromName(name),
                                    verified = false,
                                    asBusinessUserId = businessId,
                                ),
                            )
                        },
                        onOpenPost = { postId -> navController.navigate(ChildRoutes.pulsePost(postId)) },
                        onVerify = { navController.navigate(ChildRoutes.businessLegal(businessId)) },
                    )
                }
                composable(ChildRoutes.VIEW_AS) {
                    // Launch cut #2 (Personas): hidden for the first launch.
                    if (!LaunchFeatures.personas) return@composable LaunchCutPlaceholder("View as", navController)
                    ViewAsScreen(
                        onBack = { navController.popBackStack() },
                        onManagePrivacy = { navController.navigate(ChildRoutes.SETTINGS_PRIVACY) },
                        onEdit = { navController.navigate(ChildRoutes.EDIT_PROFILE) },
                    )
                }
                composable(
                    route = ChildRoutes.WAITING_ROOM,
                    arguments = listOf(navArgument(ChildRoutes.WAITING_ROOM_HOME_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    val homeId = entry.arguments?.getString(ChildRoutes.WAITING_ROOM_HOME_ID_KEY).orEmpty()
                    WaitingRoomRoute(
                        onBack = { navController.popBackStack() },
                        onNav = { nav ->
                            when (nav) {
                                WaitingRoomNav.Notifications ->
                                    navController.navigate(ChildRoutes.NOTIFICATIONS)
                                is WaitingRoomNav.BackToHome -> {
                                    navController.popBackStack(ChildRoutes.waitingRoom(nav.homeId), inclusive = true)
                                    val under = navController.currentBackStackEntry
                                    val isHome =
                                        under?.destination?.route == ChildRoutes.HOME_DASHBOARD &&
                                            under.arguments?.getString(HOME_DASHBOARD_HOME_ID_KEY) == nav.homeId
                                    if (!isHome) {
                                        navController.navigate(ChildRoutes.homeDashboard(nav.homeId)) {
                                            popUpTo(ChildRoutes.homeDashboard(nav.homeId)) { inclusive = true }
                                        }
                                    }
                                }
                                // No way into this Home yet: back to My homes, where the claim is listed, or onto
                                // it, past the Home's dashboard a waiting-room link puts under the room. While there
                                // are only claims, the Place tab's root is the claimed address. Mirrors iOS
                                // `showMyHomes`.
                                is WaitingRoomNav.MyHomes ->
                                    if (!navController.popBackStack(ChildRoutes.MY_HOMES, inclusive = false)) {
                                        navController.popBackStack(ChildRoutes.waitingRoom(nav.homeId), inclusive = true)
                                        val under = navController.currentBackStackEntry
                                        if (under?.destination?.route == ChildRoutes.HOME_DASHBOARD &&
                                            under.arguments?.getString(HOME_DASHBOARD_HOME_ID_KEY) == nav.homeId
                                        ) {
                                            navController.popBackStack()
                                        }
                                        val rootShowsMyHomes =
                                            navController.currentDestination?.route == PantopusRoute.Place.path &&
                                                currentPlaceHost?.landing?.value == HomeLanding.Homes
                                        if (!rootShowsMyHomes) navController.navigate(ChildRoutes.MY_HOMES)
                                    }
                                // Back while the claim gives no way into this Home: the screen the room was opened
                                // from (the claimed address, Today, My homes), past the Home's dashboard a
                                // waiting-room link puts under the room. Mirrors iOS `leaveRoom(withoutHome:)`.
                                is WaitingRoomNav.Leave -> {
                                    navController.popBackStack(ChildRoutes.waitingRoom(nav.homeId), inclusive = true)
                                    val under = navController.currentBackStackEntry
                                    if (under?.destination?.route == ChildRoutes.HOME_DASHBOARD &&
                                        under.arguments?.getString(HOME_DASHBOARD_HOME_ID_KEY) == nav.homeId
                                    ) {
                                        navController.popBackStack()
                                    }
                                }
                                is WaitingRoomNav.ViewClaim ->
                                    navController.navigate(ChildRoutes.MY_CLAIMS)
                                is WaitingRoomNav.UpdateEvidence ->
                                    navController.navigate(ChildRoutes.claimOwnership(nav.homeId))
                                is WaitingRoomNav.CancelClaim ->
                                    navController.navigate(ChildRoutes.cancelClaim(nav.homeId))
                                // Verification Center action cards.
                                is WaitingRoomNav.VerifyPostcard ->
                                    navController.navigate(ChildRoutes.postcardVerification(nav.homeId))
                                is WaitingRoomNav.UploadProof ->
                                    navController.navigate(ChildRoutes.verifyResidency(nav.homeId))
                                is WaitingRoomNav.LandlordVerification ->
                                    navController.navigate(ChildRoutes.verifyLandlord(nav.homeId))
                                is WaitingRoomNav.ResidencyStatus ->
                                    navController.navigate(ChildRoutes.homeResidency(nav.homeId))
                                is WaitingRoomNav.LeaveHome ->
                                    navController.navigate(ChildRoutes.leaveHome(nav.homeId))
                                WaitingRoomNav.RequestHelp ->
                                    navController.navigate(ChildRoutes.SETTINGS_HELP)
                            }
                        },
                    )
                }
                composable(
                    route = ChildRoutes.OWNER_NOTICE,
                    arguments =
                        listOf(
                            navArgument(OWNER_NOTICE_HOME_ID_KEY) { type = NavType.StringType },
                            navArgument(OWNER_NOTICE_CLAIM_ID_KEY) { type = NavType.StringType },
                        ),
                ) {
                    OwnerNoticeScreen(onClose = { navController.popBackStack() })
                }
                composable(
                    route = ChildRoutes.MEMBERSHIP_DETAIL,
                    arguments =
                        listOf(navArgument(ChildRoutes.MEMBERSHIP_DETAIL_PERSONA_ID_KEY) { type = NavType.StringType }),
                ) {
                    // Launch cut #1 (Beacon): hidden for the first launch.
                    if (!LaunchFeatures.beacon) return@composable LaunchCutPlaceholder("Memberships", navController)
                    MembershipDetailScreen(
                        onBack = { navController.popBackStack() },
                        onShare = {
                            appContext.shareText(
                                "Check out this membership on Pantopus — ${InviteLinks.siteUrl}",
                                "Share membership",
                            )
                        },
                        onOpenPersona = {
                            navController.navigate(ChildRoutes.AUDIENCE_PROFILE)
                        },
                        onUpdatePayment = {
                            navController.navigate(ChildRoutes.placeholder("Update payment"))
                        },
                        onCancel = {
                            navController.navigate(ChildRoutes.placeholder("Membership cancelled"))
                        },
                        // Change tier + refund request are real in-screen flows
                        // now (tier picker sheet / refund sheet), not
                        // placeholder pushes.
                        onOpenInbox = { resolvedPersonaId ->
                            navController.navigate(ChildRoutes.fanInbox(resolvedPersonaId))
                        },
                    )
                }
                composable(ChildRoutes.PROFESSIONAL_PROFILE) {
                    // Launch cut #2/#4 (Personas + Open Gigs): hidden for the first launch.
                    if (!(LaunchFeatures.personas && LaunchFeatures.openGigs)) {
                        return@composable LaunchCutPlaceholder("Professional profile", navController)
                    }
                    ProfessionalProfileScreen(onBack = { navController.popBackStack() })
                }
                composable(
                    route = ChildRoutes.EDIT_PERSONA,
                    arguments =
                        listOf(navArgument(ChildRoutes.EDIT_PERSONA_PERSONA_ID_KEY) { type = NavType.StringType }),
                ) {
                    // Launch cut #1/#2 (Beacon + Personas): hidden for the first launch.
                    if (!(LaunchFeatures.beacon && LaunchFeatures.personas)) {
                        return@composable LaunchCutPlaceholder("Beacons", navController)
                    }
                    EditPersonaScreen(
                        onClose = { navController.popBackStack() },
                        onViewBeacon = { handle -> navController.navigate(ChildRoutes.beaconProfile(handle)) },
                    )
                }
                composable(
                    route = ChildRoutes.COMPOSE_BROADCAST,
                    arguments =
                        listOf(navArgument(ChildRoutes.COMPOSE_BROADCAST_PERSONA_ID_KEY) { type = NavType.StringType }),
                ) {
                    // Launch cut #1 (Beacon): hidden for the first launch.
                    if (!LaunchFeatures.beacon) return@composable LaunchCutPlaceholder("Broadcasts", navController)
                    ComposeBroadcastScreen(
                        onClose = { navController.popBackStack() },
                        onSent = { navController.popBackStack() },
                    )
                }
                composable(ChildRoutes.MY_BEACON) {
                    // Launch cut #1/#2 (Beacon + Personas): hidden for the first launch.
                    if (!(LaunchFeatures.beacon && LaunchFeatures.personas)) {
                        return@composable LaunchCutPlaceholder("Beacons", navController)
                    }
                    BeaconProfileScreen(
                        onBack = { navController.popBackStack() },
                        onEditPersona = { personaId -> navController.navigate(ChildRoutes.editPersona(personaId)) },
                        onComposeBroadcast = { personaId -> navController.navigate(ChildRoutes.composeBroadcast(personaId)) },
                        onOpenInsights = { navController.navigate(ChildRoutes.AUDIENCE_PROFILE) },
                        onCreateBeacon = { navController.navigate(ChildRoutes.editPersona(EDIT_PERSONA_CREATE_ARG)) },
                    )
                }
                composable(
                    route = ChildRoutes.BEACON_PROFILE,
                    arguments = listOf(navArgument(BEACON_HANDLE_KEY) { type = NavType.StringType }),
                ) {
                    // Launch cut #1/#2 (Beacon + Personas): hidden for the first launch.
                    if (!(LaunchFeatures.beacon && LaunchFeatures.personas)) {
                        return@composable LaunchCutPlaceholder("Beacons", navController)
                    }
                    BeaconProfileScreen(
                        onBack = { navController.popBackStack() },
                        onEditPersona = { personaId -> navController.navigate(ChildRoutes.editPersona(personaId)) },
                        onComposeBroadcast = { personaId -> navController.navigate(ChildRoutes.composeBroadcast(personaId)) },
                        onFollowHandshake = { handle, tierRank ->
                            navController.navigate(ChildRoutes.privacyHandshake(handle, tierRank))
                        },
                    )
                }
                composable(
                    route = ChildRoutes.ADD_HOME_WITH_TARGET,
                    arguments =
                        listOf(
                            navArgument("joinHome") {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                            navArgument("address") {
                                type = NavType.StringType
                                nullable = true
                                defaultValue = null
                            },
                            navArgument(ChildRoutes.COMES_BACK) {
                                type = NavType.BoolType
                                defaultValue = false
                            },
                        ),
                ) { entry ->
                    // Opened from a page that waits for a home: that page has the next step.
                    val comesBack = entry.arguments?.getBoolean(ChildRoutes.COMES_BACK) == true
                    // Opened from the Place tab (or Today's add-home request, which lands as the Place tab does):
                    // a Home it creates is the tab's root once a fresh list says it can be opened.
                    val opensPlace =
                        remember(entry) {
                            val rootsOnStack = PantopusRoute.all.filter { navController.isOnBackStack(it.path) }
                            val litTab = PantopusRoute.barTabFor(top = null, rootsOnStack = rootsOnStack)
                            litTab == PantopusRoute.Place || litTab == PantopusRoute.Today
                        }
                    AddHomeWizardScreen(
                        onDismiss = { navController.popBackStack() },
                        onOpenHomes = { homeId ->
                            navController.popBackStack()
                            val host = currentPlaceHost
                            if (comesBack) {
                                Unit
                            } else if (homeId != null && host != null) {
                                host.landOnAddedHome(homeId)
                                navController.openTabRoot(PantopusRoute.Place)
                            } else {
                                navController.navigate(ChildRoutes.MY_HOMES) {
                                    popUpTo(ChildRoutes.MY_HOMES) { inclusive = true }
                                    launchSingleTop = true
                                }
                            }
                        },
                        completionOpensPlace = opensPlace,
                        // Two steps: the new Home's Place, its verify sheet open (FASTVERIFY section 9.2).
                        onOpenVerify = { homeId ->
                            navController.popBackStack()
                            val host = currentPlaceHost
                            if (comesBack) {
                                Unit
                            } else if (host != null) {
                                verifyHomeId = homeId
                                host.landOnAddedHome(homeId)
                                navController.openTabRoot(PantopusRoute.Place)
                            } else {
                                navController.navigate(ChildRoutes.MY_HOMES) {
                                    popUpTo(ChildRoutes.MY_HOMES) { inclusive = true }
                                    launchSingleTop = true
                                }
                            }
                        },
                        onOpenClaimOwnership = { homeId ->
                            navController.popBackStack()
                            navController.navigate(ChildRoutes.claimOwnership(homeId))
                        },
                        onOpenWaitingRoom = { homeId ->
                            navController.popBackStack()
                            navController.navigate(ChildRoutes.waitingRoom(homeId))
                        },
                    )
                }
                composable(ChildRoutes.FIND_HOME) {
                    FindHomeScreen(
                        onBack = { navController.popBackStack() },
                        onOpenClaimOwnership = { homeId ->
                            navController.navigate(ChildRoutes.claimOwnership(homeId))
                        },
                        onOpenHome = { homeId -> navController.navigate(ChildRoutes.homeDashboard(homeId)) },
                        onOpenAddHome = { typed -> navController.navigate(ChildRoutes.addHomeAt(typed)) },
                        onOpenInviteToken = { token ->
                            navController.navigate(ChildRoutes.tokenAccept(token))
                        },
                    )
                }
                composable(ChildRoutes.BUSINESS_WAITLIST) {
                    // Waitlist is retired — immediately forward to create wizard.
                    LaunchedEffect(Unit) {
                        navController.navigate(ChildRoutes.CREATE_BUSINESS) {
                            popUpTo(ChildRoutes.BUSINESS_WAITLIST) { inclusive = true }
                        }
                    }
                }
                composable(
                    route = ChildRoutes.CLAIM_OWNERSHIP,
                    arguments = listOf(navArgument(CLAIM_OWNERSHIP_HOME_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    val claimHomeId = entry.arguments?.getString(CLAIM_OWNERSHIP_HOME_ID_KEY).orEmpty()
                    ClaimOwnershipWizardScreen(
                        // "Confirm with your ID" (VERIFY2): the claim's own status, in the wizard's place.
                        onOpenStatus = {
                            navController.popBackStack()
                            navController.navigate(ChildRoutes.waitingRoom(claimHomeId)) { launchSingleTop = true }
                        },
                        onDismiss = { navController.popBackStack() },
                        onOpenClaimsList = {
                            navController.popBackStack()
                            navController.navigate(ChildRoutes.MY_CLAIMS)
                        },
                        onOpenFindHome = {
                            navController.popBackStack()
                            navController.navigate(ChildRoutes.FIND_HOME)
                        },
                    )
                }
                composable(
                    route = ChildRoutes.HOME_RESIDENCY,
                    arguments = listOf(navArgument(HOME_RESIDENCY_HOME_ID_KEY) { type = NavType.StringType }),
                ) {
                    HomeResidencyProgressScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { homeId, destination ->
                            navController.navigate(
                                when (destination) {
                                    HomeResidencyNavigation.Home -> ChildRoutes.homeDashboard(homeId)
                                    HomeResidencyNavigation.Document -> ChildRoutes.verifyResidency(homeId)
                                    HomeResidencyNavigation.Mail -> ChildRoutes.postcardVerification(homeId)
                                    HomeResidencyNavigation.Ownership -> ChildRoutes.claimOwnership(homeId)
                                    HomeResidencyNavigation.AddHome -> ChildRoutes.joinHome(homeId)
                                },
                            )
                        },
                    )
                }
                composable(
                    route = ChildRoutes.VERIFY_RESIDENCY,
                    arguments =
                        listOf(
                            navArgument(CLAIM_OWNERSHIP_HOME_ID_KEY) { type = NavType.StringType },
                            // Not part of the path — the default flips the
                            // wizard into its residency variant.
                            navArgument(CLAIM_VERIFICATION_TYPE_KEY) {
                                type = NavType.StringType
                                defaultValue = "residency"
                            },
                        ),
                ) { entry ->
                    val residencyHomeId = entry.arguments?.getString(CLAIM_OWNERSHIP_HOME_ID_KEY).orEmpty()
                    ClaimOwnershipWizardScreen(
                        onDismiss = { navController.popBackStack() },
                        onOpenClaimsList = {
                            navController.popBackStack()
                            navController.navigate(ChildRoutes.MY_CLAIMS)
                        },
                        onOpenFindHome = {
                            navController.popBackStack()
                            navController.navigate(ChildRoutes.FIND_HOME)
                        },
                        // The Bill check read the bill (FASTVERIFY phase 4): "You're verified" in the wizard's place.
                        onBillVerified = {
                            navController.popBackStack()
                            navController.navigate(ChildRoutes.placeVerifyStatus(residencyHomeId, PlaceVerifyMethod.DOCUMENT.slug, ""))
                        },
                    )
                }
                composable(
                    route = ChildRoutes.HOME_ISSUES,
                    arguments = listOf(navArgument(HOME_ISSUES_HOME_ID_KEY) { type = NavType.StringType }),
                ) {
                    HomeIssuesListScreen(
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.VERIFY_LANDLORD,
                    arguments = listOf(navArgument(VERIFY_LANDLORD_HOME_ID_KEY) { type = NavType.StringType }),
                ) {
                    VerifyLandlordWizardScreen(
                        onDismiss = { navController.popBackStack() },
                        onOpenDocumentVerification = { resolvedHomeId ->
                            navController.popBackStack()
                            navController.navigate(ChildRoutes.verifyResidency(resolvedHomeId))
                        },
                        onOpenPostcardVerification = { resolvedHomeId ->
                            // Replace the wizard with the postcard tracker so
                            // Back returns to the home dashboard, not the
                            // wizard.
                            navController.popBackStack()
                            navController.navigate(ChildRoutes.postcardVerification(resolvedHomeId))
                        },
                    )
                }
                composable(
                    route = ChildRoutes.POSTCARD_VERIFICATION,
                    arguments =
                        listOf(
                            navArgument(POSTCARD_VERIFICATION_HOME_ID_KEY) { type = NavType.StringType },
                        ),
                ) {
                    HomePostalScreen(
                        onBack = { navController.popBackStack() },
                        onNavigate = { homeId, destination ->
                            navController.navigate(
                                when (destination) {
                                    HomePostalNavigation.Home -> ChildRoutes.homeDashboard(homeId)
                                    HomePostalNavigation.Residency -> ChildRoutes.homeResidency(homeId)
                                    HomePostalNavigation.Ownership -> ChildRoutes.claimOwnership(homeId)
                                    HomePostalNavigation.AddHome, HomePostalNavigation.AddressWrong -> ChildRoutes.joinHome(homeId)
                                    HomePostalNavigation.Document -> ChildRoutes.verifyResidency(homeId)
                                },
                            ) { launchSingleTop = true }
                        },
                    )
                }
                composable(ChildRoutes.MY_CLAIMS) {
                    MyClaimsListScreen(
                        onStartNewClaim = { navController.navigate(ChildRoutes.ADD_HOME) },
                        onOpenClaim = { claimId ->
                            navController.navigate(ChildRoutes.claimStatus(claimId))
                        },
                        onBack = { navController.popBackStack() },
                    )
                }
                composable(
                    route = ChildRoutes.CLAIM_STATUS,
                    arguments =
                        listOf(navArgument(ChildRoutes.CLAIM_STATUS_CLAIM_ID_KEY) { type = NavType.StringType }),
                ) { entry ->
                    // Mirrors iOS `HubTabRoot`/`YouTabRoot` `.claimStatus`:
                    // the A18 "Under review" frame, not a placeholder. The
                    // backend masks every in-flight claim to `under_review`
                    // (`backend/routes/homeOwnership.js:2107`), so there is no
                    // per-claim detail beyond what the list row already shows.
                    val claimId = entry.arguments?.getString(ChildRoutes.CLAIM_STATUS_CLAIM_ID_KEY).orEmpty()
                    StatusWaitingScreen(
                        content = StatusWaitingContent.underReview(homeName = null),
                        onAction = { card -> if (card.id == "addEvidence") navController.popBackStack() },
                        onPrimary = { navController.popBackStack() },
                        onSecondary = { if (claimId.isNotEmpty()) navController.popBackStack() },
                    )
                }
                if (BuildConfig.DEBUG) {
                    composable(ChildRoutes.TOKEN_GALLERY) { TokenGalleryScreen() }
                }
            }
            // Register when the drawer opens, after the current destination's handlers (including Plans' sheet).
            // Keeping a disabled handler registered lets subsequently mounted destinations take Back instead.
            if (navDrawerState.isOpen) {
                androidx.activity.compose.BackHandler { navDrawerScope.launch { navDrawerState.close() } }
            }
            // A post link is being checked for an Around you story (a second at most): a thin bar under the status bar
            // says the tap was heard, then the reader or the post's page opens.
            if (aroundLinkChecking) {
                androidx.compose.material3.LinearProgressIndicator(
                    modifier =
                        Modifier
                            .padding(top = padding.calculateTopPadding())
                            .fillMaxWidth()
                            .height(3.dp)
                            .semantics { contentDescription = "Opening the link" }
                            .testTag("aroundLinkChecking"),
                    color = PantopusColors.primary600,
                    trackColor = PantopusColors.primary100,
                )
            }
        }
    }
}

/**
 * The Place tab's root (founder direction 2026-10-12): the tab is the person's place. Your Place for a Home they can
 * open, with nothing under it; the address they saved; the address-first screen; or My homes while every entry still
 * waits on verification. The arrival step (keep a looked-up address privately) shows over it until it is finished.
 */
@Composable
@Suppress("LongMethod", "LongParameterList")
private fun PlaceTabRoot(
    navController: NavHostController,
    scrollToTop: Flow<Unit>,
    ballotHomeId: String?,
    onBallotOpened: () -> Unit,
    onOpenMenu: () -> Unit,
    onOpenTodayRadon: (homeId: String) -> Unit = {},
    /** Tip card 16's "Set pickup day": the pickup editor for this Home. */
    onSetPickupDay: (homeId: String) -> Unit = {},
    verifyHomeId: String? = null,
    onVerifyOpened: () -> Unit = {},
    host: HomeTabHostViewModel = hiltViewModel(),
) {
    val root by host.landing.collectAsStateWithLifecycle()
    val arrivalOpen by host.arrivalOpen.collectAsStateWithLifecycle()
    val unreadCount by host.unreadCount.collectAsStateWithLifecycle()
    // Back on the root (the tab selected, the app in front again, a pushed screen closed): the lists are read again,
    // quietly. A Home joined, added, left or verified, or an address saved, anywhere: the store says so.
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        host.resolve()
        host.refreshUnread()
    }
    RefreshOnStoreChange {
        host.resolve()
        host.refreshUnread()
    }
    val openNotifications = { navController.navigate(ChildRoutes.NOTIFICATIONS) }
    val addressFocus = rememberPlaceGuidance(root, arrivalOpen, navController, onSetPickupDay)
    if (arrivalOpen) {
        PlaceArrivalStep(
            host = host,
            onClose = host::finish,
            onBack = { host.finish(keepPreview = true) },
            onToday = {
                host.finish()
                navController.navigateToRootTab(PantopusRoute.Today, restoreState = false)
            },
            onSavedPlaces = {
                host.finish()
                navController.navigate(ChildRoutes.SAVED_PLACES)
            },
            onSetUpHome = { address ->
                host.finish()
                navController.navigate(ChildRoutes.addHomeAt(address))
            },
        )
        return
    }
    PlaceRootWithDebugFiveTap(navController = navController) {
        when (val current = root) {
            HomeLanding.Loading -> PlaceDashboardSkeleton()
            is HomeLanding.Error ->
                Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg)) {
                    PlaceRootBar(unreadCount, openNotifications, onOpenMenu)
                    ErrorState(headline = "Couldn't load your place", message = current.message, onRetry = host::retry)
                }
            // Another Home is another dashboard, with its own state.
            is HomeLanding.Home ->
                key(current.homeId) {
                    PlaceRootViewed("home")
                    PlaceDashboardDestination(
                        navController = navController,
                        homeId = current.homeId,
                        onOpenMenu = onOpenMenu,
                        onSwitchHome = host::switchHome,
                        onPlaceUnavailable = host::replaceUnavailable,
                        scrollToTop = scrollToTop,
                        scrollToBallot = ballotHomeId == current.homeId,
                        onBallotOpened = onBallotOpened,
                        openVerify = verifyHomeId == current.homeId,
                        onVerifyOpened = onVerifyOpened,
                        onOpenTodayRadon = { onOpenTodayRadon(current.homeId) },
                        onSetPickupDay = { onSetPickupDay(current.homeId) },
                        // A new default changes where Place lands next time, not the Home on screen now.
                        onDefaultHomeChange = { host.switchHome(current.homeId) },
                    )
                }
            // The same dashboard: the claimed Home's public view, its claim's status on top.
            is HomeLanding.Claim ->
                key(current.homeId) {
                    PlaceRootViewed("claim")
                    PlaceDashboardDestination(
                        navController = navController,
                        homeId = current.homeId,
                        onOpenMenu = onOpenMenu,
                        onSwitchHome = host::switchHome,
                        onPlaceUnavailable = host::replaceUnavailable,
                        scrollToTop = scrollToTop,
                        scrollToBallot = ballotHomeId == current.homeId,
                        onBallotOpened = onBallotOpened,
                    )
                }
            HomeLanding.Homes -> {
                PlaceRootViewed("homes")
                MyHomesListScreen(
                    onOpenHome = { homeId -> navController.navigate(ChildRoutes.homeDashboard(homeId)) },
                    onOpenTasks = { homeId -> navController.navigate(ChildRoutes.homeTasks(homeId)) },
                    onAddHome = { navController.navigate(ChildRoutes.ADD_HOME) },
                    onFindHome = { navController.navigate(ChildRoutes.FIND_HOME) },
                    onUploadOwnershipEvidence = { homeId -> navController.navigate(ChildRoutes.claimOwnership(homeId)) },
                    onVerifyResidency = { homeId -> navController.navigate(ChildRoutes.homeResidency(homeId)) },
                    onSendResidencyDocument = { homeId -> navController.navigate(ChildRoutes.verifyResidency(homeId)) },
                    onOpenWaitingRoom = { homeId -> navController.navigate(ChildRoutes.waitingRoom(homeId)) },
                    onOpenNotifications = openNotifications,
                    unreadCount = unreadCount,
                    onOpenMenu = onOpenMenu,
                )
            }
            is HomeLanding.SavedPlace ->
                key(current.place.id) {
                    PlaceRootViewed("saved_place")
                    SavedPlaceRootScreen(
                        place = current.place,
                        unreadCount = unreadCount,
                        onOpenNotifications = openNotifications,
                        onOpenMenu = onOpenMenu,
                        onSetUpHome = { navController.navigate(ChildRoutes.addHomeAt(current.place.label)) },
                        onLookUpAddress = { navController.navigate(ChildRoutes.SAVE_PLACE) },
                        onOpenDetail = { navController.navigate(ChildRoutes.savedPlaceDetail(current.place.id, it.slug)) },
                        scrollToTop = scrollToTop,
                        onAsk = { context -> navController.navigate(ChildRoutes.askPantopus(context)) },
                    )
                }
            HomeLanding.FirstRun ->
                Box(modifier = Modifier.fillMaxSize().testTag("place.firstRun")) {
                    PlaceRootViewed("first_run")
                    PlaceLaunchScreen(
                        onSignIn = {},
                        onCreateAccount = {},
                        onSavePreview = host::openArrival,
                        embedded = PlaceLaunchEmbedding(unreadCount, openNotifications, onOpenMenu, addressFocus),
                        onSetUpHome = { address -> navController.navigate(ChildRoutes.addHomeAt(address)) },
                    )
                }
        }
    }
}

/**
 * Guidance cards on Place's root: what it shows (cards 1, 2, 8, 11, 12 and 16–27), not ready while it loads, fails or
 * the arrival step covers it; and a reminder's button (24, 25 and 27) or card 16's "Set pickup day", its next step on
 * what Place shows (26 is Your Place's own). Returns the address box's focus, for 24.
 */
@Composable
@Suppress("CyclomaticComplexMethod")
private fun rememberPlaceGuidance(
    root: HomeLanding,
    arrivalOpen: Boolean,
    navController: NavHostController,
    onSetPickupDay: (homeId: String) -> Unit,
): FocusRequester {
    val shows =
        when (root) {
            HomeLanding.FirstRun -> GuidancePlaceShows.FirstRun
            is HomeLanding.SavedPlace -> GuidancePlaceShows.SavedPlace
            is HomeLanding.Home -> GuidancePlaceShows.Home
            is HomeLanding.Claim -> GuidancePlaceShows.Claim
            HomeLanding.Homes -> GuidancePlaceShows.Homes
            else -> null
        }
    GuidanceSpot(
        GuidanceSpotFacts(
            GuidanceScreen.Place,
            ready = shows != null && !arrivalOpen,
            place = shows,
            homeId = (root as? HomeLanding.Home)?.homeId,
            savedAt = (root as? HomeLanding.SavedPlace)?.place?.createdAt,
        ),
    )
    val guidance = LocalGuidance.current
    LaunchedEffect(shows) { if (shows == GuidancePlaceShows.SavedPlace) guidance?.note(GuidanceFlags.SAVED_ADDRESS) }
    val addressFocus = remember { FocusRequester() }
    LaunchedEffect(guidance?.action, root) {
        val host = guidance ?: return@LaunchedEffect
        when (root) {
            HomeLanding.FirstRun -> if (host.takeAction(GuidanceAction.AddAddress)) runCatching { addressFocus.requestFocus() }
            is HomeLanding.SavedPlace ->
                if (host.takeAction(GuidanceAction.SetUpHome)) navController.navigate(ChildRoutes.addHomeAt(root.place.label))
            is HomeLanding.Home ->
                if (host.takeAction(GuidanceAction.Invite)) {
                    navController.navigate(ChildRoutes.homeMembers(root.homeId, MembersTab.INVITE))
                } else if (host.takeAction(GuidanceAction.SetPickupDay)) {
                    onSetPickupDay(root.homeId)
                }
            else -> Unit
        }
    }
    return addressFocus
}

/** Your Place for one Home, with the same doors whether it is the Place tab's root or pushed on top by a link. */
@Composable
@Suppress("LongParameterList")
private fun PlaceDashboardDestination(
    navController: NavHostController,
    homeId: String,
    onOpenMenu: () -> Unit,
    onSwitchHome: (String) -> Unit,
    onPlaceUnavailable: (String) -> Unit,
    scrollToTop: Flow<Unit>? = null,
    onDefaultHomeChange: () -> Unit = {},
    scrollToBallot: Boolean = false,
    onBallotOpened: () -> Unit = {},
    onOpenTodayRadon: (() -> Unit)? = null,
    /** The row and the step that say "Set your pickup day" (this Home's Today, its pickup editor open); null: none here. */
    onSetPickupDay: (() -> Unit)? = null,
    openVerify: Boolean = false,
    onVerifyOpened: () -> Unit = {},
) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val inviteShare: InviteShareViewModel = hiltViewModel()
    CompositionLocalProvider(LocalSetPickupDay provides onSetPickupDay) {
        PlaceDashboardScreen(
            homeId = homeId,
            onOpenSection = { hid, slug -> navController.navigate(ChildRoutes.placeDetail(hid, slug)) },
            // "Worth a look": an overdue or due task opens its own page.
            onOpenTask = { taskId -> navController.navigate(ChildRoutes.householdTaskDetail(homeId, taskId)) },
            onSwitchHome = onSwitchHome,
            onAddPlace = { navController.navigate(ChildRoutes.ADD_HOME) },
            // Wedge v2 D3: each door is a real flow, never a status mock-up.
            onStartVerify = { method, address -> navController.openPlaceVerify(method, homeId, address) },
            // A residency document already in review: its status, not a second upload.
            onOpenVerificationStatus = { navController.navigate(ChildRoutes.waitingRoom(homeId)) },
            onLeaveHome = { navController.navigate(ChildRoutes.leaveHome(homeId)) },
            onOpenPulse = { navController.navigate(ChildRoutes.placePulse(homeId)) },
            onComposeMessage = { address -> navController.navigate(ChildRoutes.neighborCompose(homeId, address)) },
            onOpenInbox = { navController.navigate(ChildRoutes.NEIGHBOR_INBOX) },
            onOpenVerifiedHomes = { navController.navigate(ChildRoutes.VERIFIED_HOMES_NEARBY) },
            onInviteNeighbors = { inviteShare.share(context, NEIGHBORHOOD_INVITE_MESSAGE, "Invite homes near you") },
            // The just-moved card's mail step: a mailbox page, so it opens on the Mail tab.
            onOpenPrivacyMirror = { navController.navigate(ChildRoutes.placePrivacyMirror(homeId)) },
            onOpenHomeTools = { navController.navigate(ChildRoutes.homeDashboard(homeId)) },
            onOpenHomeShortcut = { shortcut ->
                navController.navigate(
                    when (shortcut) {
                        PlaceHomeShortcut.TASKS -> ChildRoutes.homeTasks(homeId)
                        PlaceHomeShortcut.MEMBERS -> ChildRoutes.homeMembers(homeId)
                        PlaceHomeShortcut.DOCUMENTS -> ChildRoutes.homeDocs(homeId)
                        PlaceHomeShortcut.EMERGENCY -> ChildRoutes.homeEmergency(homeId)
                    },
                )
            },
            onOpenMenu = onOpenMenu,
            onOpenNotifications = { navController.navigate(ChildRoutes.NOTIFICATIONS) },
            onPlaceUnavailable = onPlaceUnavailable,
            onManageHomes = { navController.navigate(ChildRoutes.MY_HOMES) },
            onDefaultHomeChange = onDefaultHomeChange,
            scrollToTop = scrollToTop,
            scrollToBallot = scrollToBallot,
            onBallotOpened = onBallotOpened,
            onAsk = { context -> navController.navigate(ChildRoutes.askPantopus(context)) },
            onOpenTodayRadon = onOpenTodayRadon,
            onOpenTaxAppeal = { navController.navigate(ChildRoutes.taxAppeal(homeId)) },
            openVerify = openVerify,
            onVerifyOpened = onVerifyOpened,
        )
    }
}

/**
 * The arrival step over a lookup: keep the address privately, then See Today, View saved places, Set up a Home or
 * Continue exploring. Saved places' "Save a place" shows it, and so does the Place tab's root (a preview carried
 * through sign-in, or the first-run screen's Continue). The closing buttons call [onClose]; Back calls [onBack].
 */
@Composable
private fun PlaceArrivalStep(
    host: HomeTabHostViewModel,
    onClose: () -> Unit,
    onToday: () -> Unit,
    onSavedPlaces: () -> Unit,
    onSetUpHome: (String?) -> Unit,
    onBack: () -> Unit = onClose,
) {
    val arrival by host.arrival.collectAsStateWithLifecycle()
    androidx.activity.compose.BackHandler { if (!arrival.isSaving) onBack() }
    if (arrival.draft == null) {
        ErrorState(
            headline = "This preview is no longer available",
            message = "Look up the address again to save it for this account.",
            onRetry = onClose,
        )
    } else {
        PendingPlaceScreen(
            state = arrival,
            onSave = host::save,
            onDone = onClose,
            onToday = onToday,
            onSavedPlaces = onSavedPlaces,
            onSetUpHome = onSetUpHome,
            onRetryPreview = host::loadPreview,
        )
    }
}

/** Observe the developer gesture (five taps in the top-left corner) without putting a touch target over the root. */
@Composable
@Suppress("ModifierMissing")
private fun PlaceRootWithDebugFiveTap(
    navController: NavHostController,
    content: @Composable () -> Unit,
) {
    if (!BuildConfig.DEBUG) {
        content()
        return
    }
    Box(Modifier.observeDebugTaps { navController.navigate(ChildRoutes.TOKEN_GALLERY) }) {
        content()
    }
}

/** Initial-pass observation deliberately never consumes a pointer change. */
private fun Modifier.observeDebugTaps(onFifthTap: () -> Unit): Modifier =
    pointerInput(Unit) {
        val target = 44.dp.toPx()
        awaitPointerEventScope {
            var taps = 0
            var lastTap = 0L
            var started = 0L
            var origin = androidx.compose.ui.geometry.Offset.Zero
            var candidate = false
            while (true) {
                val change = awaitPointerEvent(androidx.compose.ui.input.pointer.PointerEventPass.Initial).changes.singleOrNull()
                if (change == null) {
                    candidate = false
                    taps = 0
                    continue
                }
                if (change.pressed && !change.previousPressed) {
                    origin = change.position
                    started = change.uptimeMillis
                    candidate = origin.x in 0f..target && origin.y in 0f..target
                }
                if ((change.position - origin).getDistance() > viewConfiguration.touchSlop) candidate = false
                if (!change.pressed && change.previousPressed) {
                    if (candidate && change.uptimeMillis - started < viewConfiguration.longPressTimeoutMillis) {
                        val now = change.uptimeMillis
                        taps = if (now - lastTap < FIVE_TAP_WINDOW_MS) taps + 1 else 1
                        lastTap = now
                        if (taps >= DEBUG_GALLERY_TAP_COUNT) {
                            taps = 0
                            onFifthTap()
                        }
                    }
                    candidate = false
                }
            }
        }
    }

private const val DEBUG_GALLERY_TAP_COUNT = 5
private const val FIVE_TAP_WINDOW_MS: Long = 1_500L

/**
 * Launch cut (2026-09-27): what a route into a feature hidden for the first
 * launch renders in place of its screen — the existing not-yet-available
 * placeholder with Back. Entry points are hidden; this catches any other path.
 */
@Composable
internal fun LaunchCutPlaceholder(
    label: String,
    navController: NavHostController,
) {
    NotYetAvailableView(tabName = label, icon = PantopusIcon.Info, onBack = { navController.popBackStack() })
}

/** The placeholder title for a link [DeepLinkRouter.isLaunchAvailable] turned away. */
private fun launchCutLabel(destination: DeepLinkRouter.Destination): String =
    when {
        // Mailbox is off for launch (contract §9): every mailbox link and mail push lands here.
        !LaunchFeatures.mailbox && LaunchFeature.MAILBOX in DeepLinkRouter.launchFeaturesFor(destination) -> "Mailbox"
        else -> launchCutFeatureLabel(destination)
    }

private fun launchCutFeatureLabel(destination: DeepLinkRouter.Destination): String =
    when (destination) {
        is DeepLinkRouter.Destination.Listing -> "Marketplace"
        is DeepLinkRouter.Destination.Gig -> "Posting tasks"
        DeepLinkRouter.Destination.DiscoverHub -> "Discover"
        is DeepLinkRouter.Destination.BookingDetail,
        DeepLinkRouter.Destination.MyBookings,
        DeepLinkRouter.Destination.MyPackages,
        is DeepLinkRouter.Destination.BookPage,
        is DeepLinkRouter.Destination.BookOneOff,
        is DeepLinkRouter.Destination.ManageBooking,
        -> "Bookings"
        is DeepLinkRouter.Destination.MailTranslation -> "Mail translation"
        DeepLinkRouter.Destination.Earn -> "Earn"
        is DeepLinkRouter.Destination.Unboxing -> "Package unboxing"
        DeepLinkRouter.Destination.ViewAs -> "View as"
        else -> "Beacons"
    }

/** What a member may do from Mail & Offers, for a page `ads.view` opened. */
private fun mailOffersAccess(access: BusinessAccessDto) =
    MailOffersAccess(
        manages = access.allows("ads.manage"),
        // `ads.view` is one of the three that may scan.
        scans = true,
        setsOrdering = access.allows(BusinessPermission.ORDERS_MANAGE),
        setsPunchCard = access.allows(BusinessPermission.CATALOG_MANAGE),
    )

/** The screen a business link's section opens over its owner view; null when the owner view itself shows it. */
@Suppress("CyclomaticComplexMethod")
private fun businessSectionRoute(
    businessId: String,
    section: String?,
    opens: String? = null,
): String? =
    when (section) {
        "insights" -> ChildRoutes.businessOwnerSection(businessId, OwnerSection.Insights)
        "reviews" -> ChildRoutes.businessOwnerSection(businessId, OwnerSection.Reviews)
        "customers" -> ChildRoutes.businessCustomers(businessId)
        "mail-offers", "mail", "mail_offers" -> MailOffersRoutes.businessMailOffers(businessId, "", opens)
        "money" -> ChildRoutes.businessMoney(businessId)
        "statement" -> ChildRoutes.businessStatement(businessId)
        "quotes" -> ChildRoutes.businessQuotes(businessId)
        "crew-days" -> CrewDayRoutes.crewList(businessId)
        "catalog" -> ChildRoutes.businessCatalog(businessId, opens)
        "orders" -> ChildRoutes.businessOrders(businessId)
        "team" -> ChildRoutes.businessTeam(businessId)
        "locations" -> ChildRoutes.businessLocations(businessId)
        "inbox" -> ChildRoutes.businessInbox(businessId)
        "pages" -> ChildRoutes.businessPages(businessId)
        "activity" -> ChildRoutes.businessActivity(businessId)
        "bookings" -> SchedulingRoutes.businessBookings(businessId).takeIf { LaunchFeatures.publicScheduling }
        else -> null
    }

/** The owner dashboard of [businessId] and where everything on it goes, opened whole or on one [section]. */
@Composable
private fun BusinessOwnerRoute(
    navController: NavHostController,
    businessId: String,
    section: OwnerSection? = null,
    /** Inside Business Mode: what its Back does there (the tab stays). */
    onBack: () -> Unit = { navController.popBackStack() },
    /** Inside Business Mode: the dashboard's rows that are tabs now open those tabs; null: the screens as before. */
    tabs: ((BusinessTab, BusinessSub?) -> Unit)? = null,
) {
    BusinessOwnerScreen(
        onBack = onBack,
        onEditPage = { navController.navigate(ChildRoutes.editBusinessPage(businessId)) },
        // Business settings are the page's profile fields, which the page
        // editor edits (web `/app/business/[id]/settings/profile`).
        onOpenSettings = { navController.navigate(ChildRoutes.editBusinessPage(businessId)) },
        onOpenTeam = { navController.navigate(ChildRoutes.businessTeam(businessId)) },
        onOpenPages = { navController.navigate(ChildRoutes.businessPages(businessId)) },
        onOpenPayments = {
            navController.navigate(ChildRoutes.businessPaymentsOwner(businessId))
        },
        onOpenInvoices = {
            navController.navigate(ChildRoutes.businessInvoicesOwner(businessId))
        },
        onOpenLegal = { navController.navigate(ChildRoutes.businessLegal(businessId)) },
        onOpenMoney = { navController.navigate(ChildRoutes.businessMoney(businessId)) },
        onClaim = { navController.navigate(ChildRoutes.businessClaim(businessId)) },
        onOpenFile = { navController.navigate(ChildRoutes.businessFile(businessId)) },
        onOpenChatRoom = { roomId, name, _ ->
            navController.navigate(
                ChildRoutes.chatConversationRoom(
                    roomId = roomId,
                    displayName = name,
                    initials = initialsFromName(name),
                    verified = false,
                    asBusinessUserId = businessId,
                ),
            )
        },
        onOpenPost = { postId -> navController.navigate(ChildRoutes.pulsePost(postId)) },
        onShareMoment = { id -> navController.navigate(MomentsRoutes.composeAsBusiness(id)) },
        onOpenCustomers = {
            tabs?.invoke(BusinessTab.Customers, BusinessSub.Customers) ?: navController.navigate(ChildRoutes.businessCustomers(businessId))
        },
        onOpenStatement = { navController.navigate(ChildRoutes.businessStatement(businessId)) },
        onOpenMailOffers = { name, starts -> navController.navigate(MailOffersRoutes.businessMailOffers(businessId, name, starts)) },
        onOpenCatalogItem = { itemId -> navController.navigate(ChildRoutes.businessCatalog(businessId, itemId)) },
        onOpenReviewsTab = tabs?.let { open -> { open(BusinessTab.Customers, BusinessSub.Reviews) } },
        onOpenBookings =
            ({ navController.navigate(SchedulingRoutes.businessBookings(businessId)) }).takeIf { LaunchFeatures.publicScheduling },
        onOpenBookingSetup = {
            navController.navigate(SchedulingRoutes.hub(SchedulingRoutes.OWNER_KIND_BUSINESS, businessId))
        },
        onOpenLocations = { navController.navigate(ChildRoutes.businessLocations(businessId)) },
        onOpenOrders = {
            tabs?.invoke(BusinessTab.Orders, BusinessSub.Orders) ?: navController.navigate(ChildRoutes.businessOrders(businessId))
        },
        onOpenPunchCard = {
            tabs?.invoke(BusinessTab.Customers, BusinessSub.Loyalty) ?: navController.navigate(ChildRoutes.businessLoyalty(businessId))
        },
        section = section,
    )
}

/**
 * §1C-b — maps a navigation-drawer destination onto an existing route.
 * Destinations with no shipped native route fall back to the NotYetAvailable
 * placeholder. Home / Business destinations read the active id from [context]
 * (mirrors iOS `HubTabRoot.route(forDrawer:context:)`).
 */
@Suppress("CyclomaticComplexMethod")
private fun routeForDrawer(
    destination: NavigationDrawerDestination,
    context: NavigationDrawerContext,
): String =
    when (destination) {
        // "To pay": the received list, retitled (money loop, Dec 3).
        NavigationDrawerDestination.ToPay -> ChildRoutes.RECEIVED_INVOICES
        NavigationDrawerDestination.TakenCareOf -> ChildRoutes.SETTINGS_RULES
        NavigationDrawerDestination.MyBookings -> SchedulingRoutes.MY_BOOKINGS
        NavigationDrawerDestination.MyOrders -> ChildRoutes.MY_ORDERS
        NavigationDrawerDestination.CrewDays -> CrewDayRoutes.MINE
        NavigationDrawerDestination.PickupOrders -> ChildRoutes.PICKUP_ORDERS
        NavigationDrawerDestination.Rewards -> ChildRoutes.REWARDS
        NavigationDrawerDestination.OrderBookShop -> ChildRoutes.ORDER_BOOK_SHOP
        NavigationDrawerDestination.Marketplace -> ChildRoutes.MARKETPLACE
        NavigationDrawerDestination.OpenTasks -> ChildRoutes.GIGS_FEED
        // The host opens the Create or ask sheet for it; this is only its fallback, the Pulse composer.
        NavigationDrawerDestination.PostOrAsk -> ChildRoutes.composePost(PulseIntent.All.key)
        NavigationDrawerDestination.MyHomes -> ChildRoutes.MY_HOMES
        NavigationDrawerDestination.MyBusinesses -> ChildRoutes.MY_BUSINESSES
        NavigationDrawerDestination.Connections -> ChildRoutes.CONNECTIONS
        // The Mail tab (the Mail tab, 2026-10-27): its top screen is the Mailbox.
        NavigationDrawerDestination.Mailbox -> PantopusRoute.Mail.path
        // Privacy holds Delete account; iOS opens the same screen from this row.
        NavigationDrawerDestination.ProfileAndPrivacy -> ChildRoutes.SETTINGS_PRIVACY
        NavigationDrawerDestination.BeaconUpdates -> ChildRoutes.BEACONS_FEED
        NavigationDrawerDestination.Search -> ChildRoutes.UNIVERSAL_SEARCH
        NavigationDrawerDestination.DiscoverNeighbors -> ChildRoutes.DISCOVER_HUB
        NavigationDrawerDestination.DiscoverBusinesses -> ChildRoutes.BUSINESS_MAP
        NavigationDrawerDestination.MyBeacon -> ChildRoutes.MY_BEACON
        NavigationDrawerDestination.MyListings -> ChildRoutes.MY_LISTINGS
        NavigationDrawerDestination.MyPulse -> ChildRoutes.MY_POSTS
        // A person's own booking page, services, hours and the bookings people made with them.
        NavigationDrawerDestination.Scheduling -> SchedulingRoutes.HUB
        NavigationDrawerDestination.SupportTrains -> ChildRoutes.SUPPORT_TRAINS
        NavigationDrawerDestination.MyTasks -> ChildRoutes.MY_TASKS
        NavigationDrawerDestination.MyBids -> ChildRoutes.MY_BIDS
        NavigationDrawerDestination.OffersAndBids -> ChildRoutes.OFFERS
        // The steps say what a job includes and can let Pantopus handle it; the quick form stays for edits and businesses.
        NavigationDrawerDestination.PostTask ->
            if (DealSwitches.isScopeOn) ChildRoutes.composeGig(GigsCategory.All.key) else ChildRoutes.quickPostGig(GigsCategory.All.key)
        NavigationDrawerDestination.WalletAndPayments -> ChildRoutes.WALLET
        NavigationDrawerDestination.TaxAppeal -> ChildRoutes.taxAppeal(null)
        NavigationDrawerDestination.Settings -> ChildRoutes.MENU
        NavigationDrawerDestination.HelpSupport -> ChildRoutes.SETTINGS_HELP
        // Home rows: each opens its screen for the Home picked in the switcher.
        NavigationDrawerDestination.HomeMailbox -> PantopusRoute.Mail.path
        NavigationDrawerDestination.HomeProperty,
        NavigationDrawerDestination.HomeOverview,
        NavigationDrawerDestination.HomeRecord,
        NavigationDrawerDestination.HomeTasks,
        NavigationDrawerDestination.HomeIssues,
        NavigationDrawerDestination.HomeMaintenance,
        NavigationDrawerDestination.HomeBills,
        NavigationDrawerDestination.HomeMembers,
        NavigationDrawerDestination.HomeOwners,
        NavigationDrawerDestination.HomePackages,
        NavigationDrawerDestination.HomeDocuments,
        NavigationDrawerDestination.HomeEmergency,
        NavigationDrawerDestination.HomeAccessCodes,
        NavigationDrawerDestination.HomeGuestPasses,
        NavigationDrawerDestination.HomePets,
        NavigationDrawerDestination.HomeCalendar,
        NavigationDrawerDestination.HomePolls,
        NavigationDrawerDestination.HomeSettings,
        -> homeRouteForDrawer(destination, context as? NavigationDrawerContext.Home)
        // Business rows: each opens its screen for the Business picked in the switcher.
        NavigationDrawerDestination.BusinessOverview,
        NavigationDrawerDestination.BusinessPunchCard,
        NavigationDrawerDestination.BusinessProfileRow,
        NavigationDrawerDestination.BusinessFile,
        NavigationDrawerDestination.BusinessLocations,
        NavigationDrawerDestination.BusinessCatalog,
        NavigationDrawerDestination.BusinessPages,
        NavigationDrawerDestination.BusinessOrders,
        NavigationDrawerDestination.BusinessInbox,
        NavigationDrawerDestination.BusinessBookings,
        NavigationDrawerDestination.BusinessBookingSetup,
        NavigationDrawerDestination.BusinessInsights,
        NavigationDrawerDestination.BusinessCustomers,
        NavigationDrawerDestination.BusinessReviews,
        NavigationDrawerDestination.BusinessQuotes,
        NavigationDrawerDestination.BusinessCrewDays,
        NavigationDrawerDestination.BusinessMailOffers,
        NavigationDrawerDestination.BusinessScanCoupon,
        NavigationDrawerDestination.BusinessActivity,
        NavigationDrawerDestination.BusinessPostTask,
        NavigationDrawerDestination.BusinessTeam,
        NavigationDrawerDestination.BusinessMoney,
        NavigationDrawerDestination.BusinessInvoices,
        NavigationDrawerDestination.BusinessPayments,
        NavigationDrawerDestination.BusinessLegal,
        NavigationDrawerDestination.BusinessSettings,
        -> businessRouteForDrawer(destination, context as? NavigationDrawerContext.Business)
        // The switcher's "Add a business".
        NavigationDrawerDestination.CreateBusiness -> ChildRoutes.CREATE_BUSINESS
    }

/** A Home row's screen for [home], the Home the menu is on (My homes without one). */
@Suppress("CyclomaticComplexMethod")
private fun homeRouteForDrawer(
    destination: NavigationDrawerDestination,
    home: NavigationDrawerContext.Home?,
): String {
    val id = home?.id ?: return ChildRoutes.MY_HOMES
    return when (destination) {
        NavigationDrawerDestination.HomeProperty -> ChildRoutes.propertyDetails(id)
        NavigationDrawerDestination.HomeRecord -> ChildRoutes.homeRecord(id)
        NavigationDrawerDestination.HomeTasks -> ChildRoutes.homeTasks(id)
        NavigationDrawerDestination.HomeIssues -> ChildRoutes.homeIssues(id)
        NavigationDrawerDestination.HomeMaintenance -> ChildRoutes.homeMaintenance(id)
        NavigationDrawerDestination.HomeBills -> ChildRoutes.homeBills(id)
        NavigationDrawerDestination.HomeMembers -> ChildRoutes.homeMembers(id)
        NavigationDrawerDestination.HomeOwners -> ChildRoutes.homeOwners(id)
        NavigationDrawerDestination.HomePackages -> ChildRoutes.homePackages(id)
        NavigationDrawerDestination.HomeDocuments -> ChildRoutes.homeDocs(id)
        NavigationDrawerDestination.HomeEmergency -> ChildRoutes.homeEmergency(id)
        NavigationDrawerDestination.HomeAccessCodes -> ChildRoutes.accessCodes(id, home.title)
        NavigationDrawerDestination.HomeGuestPasses -> ChildRoutes.guestPasses(id)
        NavigationDrawerDestination.HomePets -> ChildRoutes.homePets(id)
        NavigationDrawerDestination.HomeCalendar -> ChildRoutes.homeCalendar(id)
        NavigationDrawerDestination.HomePolls -> ChildRoutes.homePolls(id)
        NavigationDrawerDestination.HomeSettings -> ChildRoutes.homeSettings(id)
        else -> ChildRoutes.homeDashboard(id)
    }
}

/** A Business row's screen for [business], the Business the menu is on (My businesses without one). */
@Suppress("CyclomaticComplexMethod")
private fun businessRouteForDrawer(
    destination: NavigationDrawerDestination,
    business: NavigationDrawerContext.Business?,
): String {
    val businessId = business?.id?.takeIf { it.isNotEmpty() } ?: return ChildRoutes.MY_BUSINESSES
    return when (destination) {
        NavigationDrawerDestination.BusinessProfileRow -> ChildRoutes.businessProfile(businessId)
        NavigationDrawerDestination.BusinessFile -> ChildRoutes.businessFile(businessId)
        NavigationDrawerDestination.BusinessLocations -> ChildRoutes.businessLocations(businessId)
        NavigationDrawerDestination.BusinessCatalog -> ChildRoutes.businessCatalog(businessId)
        // C4 — the custom-pages CMS (iOS and the web's Pages tab), not the profile-field editor.
        NavigationDrawerDestination.BusinessPages -> ChildRoutes.businessPages(businessId)
        NavigationDrawerDestination.BusinessOrders -> ChildRoutes.businessOrders(businessId)
        NavigationDrawerDestination.BusinessPunchCard -> ChildRoutes.businessLoyalty(businessId)
        NavigationDrawerDestination.BusinessInbox -> ChildRoutes.businessInbox(businessId)
        NavigationDrawerDestination.BusinessBookings -> SchedulingRoutes.businessBookings(businessId)
        NavigationDrawerDestination.BusinessBookingSetup -> SchedulingRoutes.hub(SchedulingRoutes.OWNER_KIND_BUSINESS, businessId)
        NavigationDrawerDestination.BusinessInsights -> ChildRoutes.businessOwnerSection(businessId, OwnerSection.Insights)
        NavigationDrawerDestination.BusinessReviews -> ChildRoutes.businessOwnerSection(businessId, OwnerSection.Reviews)
        NavigationDrawerDestination.BusinessQuotes -> ChildRoutes.businessQuotes(businessId)
        NavigationDrawerDestination.BusinessCrewDays -> CrewDayRoutes.crewList(businessId)
        NavigationDrawerDestination.BusinessScanCoupon -> ChildRoutes.businessOwnerSection(businessId, OwnerSection.Scan)
        NavigationDrawerDestination.BusinessCustomers -> ChildRoutes.businessCustomers(businessId)
        NavigationDrawerDestination.BusinessMailOffers -> MailOffersRoutes.businessMailOffers(businessId, business.title)
        NavigationDrawerDestination.BusinessActivity -> ChildRoutes.businessActivity(businessId)
        NavigationDrawerDestination.BusinessPostTask -> ChildRoutes.quickPostGig(GigsCategory.All.key)
        NavigationDrawerDestination.BusinessTeam -> ChildRoutes.businessTeam(businessId)
        NavigationDrawerDestination.BusinessMoney -> ChildRoutes.businessMoney(businessId)
        NavigationDrawerDestination.BusinessInvoices -> ChildRoutes.businessInvoicesOwner(businessId)
        // C3 — the business's own Stripe Connect surface, not the personal payout settings.
        NavigationDrawerDestination.BusinessPayments -> ChildRoutes.businessPaymentsOwner(businessId)
        NavigationDrawerDestination.BusinessLegal -> ChildRoutes.businessLegal(businessId)
        // Business settings are the page's profile fields, publishing and closing, which the page editor holds (the
        // owner screen's gear opens it).
        NavigationDrawerDestination.BusinessSettings -> ChildRoutes.editBusinessPage(businessId)
        else -> ChildRoutes.businessOwner(businessId)
    }
}

/** A screen a search named ("my receipts"), over the search; null for a tab, Business Mode or a feature this build has off. */
private fun routeForGoTo(place: GoToPlaceDto): String? =
    if (place.homeId != null) {
        homeRouteForGoTo(place.key, place.homeId.orEmpty())
    } else {
        moneyRouteForGoTo(place.key) ?: accountRouteForGoTo(place.key) ?: mailRouteForGoTo(place.key) ?: otherRouteForGoTo(place.key)
    }

private fun moneyRouteForGoTo(key: String): String? =
    when (key) {
        "pay" -> ChildRoutes.walletAsk("pay")
        "request_money" -> ChildRoutes.newMessageMoney("request")
        "scan_qr" -> ChildRoutes.walletAsk("scan")
        "wallet" -> ChildRoutes.WALLET
        "payment_methods" -> ChildRoutes.SETTINGS_PAYMENTS
        "bills_to_pay" -> ChildRoutes.myOrders(ActivitySegment.Active)
        "receipts" -> ChildRoutes.myOrders(ActivitySegment.Receipts)
        "orders" -> ChildRoutes.myOrders(ActivitySegment.Orders)
        "bookings" -> ChildRoutes.myOrders(ActivitySegment.Bookings).takeIf { LaunchFeatures.publicScheduling }
        "rewards" -> ChildRoutes.myOrders(ActivitySegment.Rewards)
        "session_packages" -> SchedulingRoutes.MY_PACKAGES.takeIf { LaunchFeatures.publicScheduling }
        "booking_page" -> SchedulingRoutes.HUB.takeIf { LaunchFeatures.publicScheduling }
        "activity" -> ChildRoutes.myOrders(null)
        "shop" -> ChildRoutes.ORDER_BOOK_SHOP
        else -> null
    }

@Suppress("CyclomaticComplexMethod")
private fun accountRouteForGoTo(key: String): String? =
    when (key) {
        "profile", "invite_people" -> PantopusRoute.Profile.path
        "edit_profile" -> ChildRoutes.EDIT_PROFILE
        "settings" -> ChildRoutes.MENU
        "notification_settings" -> ChildRoutes.SETTINGS_NOTIFICATIONS
        "privacy" -> ChildRoutes.SETTINGS_PRIVACY
        "blocked" -> ChildRoutes.SETTINGS_BLOCKED_USERS
        "password" -> ChildRoutes.SETTINGS_PASSWORD
        "delete_account" -> ChildRoutes.SETTINGS_PRIVACY_DELETE
        "security" -> ChildRoutes.SETTINGS_DEVICES
        "memory" -> ChildRoutes.SETTINGS_MEMORY
        "taken_care_of" -> ChildRoutes.SETTINGS_RULES
        "help" -> ChildRoutes.SETTINGS_HELP
        "tips" -> ChildRoutes.GUIDANCE_TIPS
        "legal" -> ChildRoutes.SETTINGS_LEGAL
        "data_export" -> ChildRoutes.SETTINGS_DATA_EXPORT
        "known_businesses" -> ChildRoutes.SETTINGS_BUSINESSES_THAT_KNOW_ME
        // Both are cards of the Privacy page.
        "app_lock", "made_up_name" -> ChildRoutes.SETTINGS_PRIVACY
        // "Games and teams" there.
        "teams" -> ChildRoutes.SETTINGS_NOTIFICATIONS
        // Its share button is at the top right.
        "share_profile" -> PantopusRoute.Profile.path
        else -> null
    }

/** What Mail holds; none while Mail is off, letters and community mail also while its extras are. */
private fun mailRouteForGoTo(key: String): String? =
    when (key) {
        "mail_search" -> ChildRoutes.MAILBOX_SEARCH
        "hold_mail" -> ChildRoutes.MAILBOX_VACATION
        "stamps", "stamp_book" -> ChildRoutes.STAMPS
        "mail_tasks" -> ChildRoutes.mailTaskList()
        "mail_records" -> ChildRoutes.MAILBOX_HOME_RECORDS
        "write_letter" -> ChildRoutes.CEREMONIAL_MAIL.takeIf { LaunchFeatures.mailExtras }
        "mail_community" -> ChildRoutes.MAILBOX_COMMUNITY.takeIf { LaunchFeatures.mailExtras }
        else -> null
    }.takeIf { LaunchFeatures.mailbox }

@Suppress("CyclomaticComplexMethod")
private fun otherRouteForGoTo(key: String): String? =
    when (key) {
        "new_post" -> ChildRoutes.composePost(PulseIntent.All.key)
        "new_moment" -> MomentsRoutes.compose()
        "new_plan" -> PlansRoutes.host()
        "crew_days" -> CrewDayRoutes.MINE
        "support_trains" -> ChildRoutes.SUPPORT_TRAINS
        "support_train_new" -> ChildRoutes.START_SUPPORT_TRAIN
        "sell" -> ChildRoutes.COMPOSE_LISTING.takeIf { LaunchFeatures.marketplace }
        "my_listings" -> ChildRoutes.MY_LISTINGS.takeIf { LaunchFeatures.marketplace }
        "marketplace" -> ChildRoutes.MARKETPLACE.takeIf { LaunchFeatures.marketplace }
        "post_task" -> ChildRoutes.quickPostGig(GigsCategory.All.key).takeIf { LaunchFeatures.openGigs }
        "my_tasks" -> ChildRoutes.MY_TASKS.takeIf { LaunchFeatures.openGigs }
        "tasks" -> ChildRoutes.GIGS_FEED.takeIf { LaunchFeatures.openGigs }
        "your_week" -> TakenCarePages.WEEK
        "home_away" -> TakenCarePages.atHome()
        "messages" -> PantopusRoute.Messages.path
        "new_message" -> ChildRoutes.NEW_MESSAGE
        "new_group" -> ChildRoutes.NEW_GROUP
        "connections" -> ChildRoutes.CONNECTIONS
        "find_people" -> ChildRoutes.UNIVERSAL_SEARCH
        "verified_homes" -> ChildRoutes.VERIFIED_HOMES_NEARBY
        "other_address" -> ChildRoutes.SAVE_PLACE
        // My homes ends with "Rental properties on the web".
        "rentals" -> ChildRoutes.MY_HOMES
        "notifications" -> ChildRoutes.NOTIFICATIONS
        "saved" -> ChildRoutes.saved(null)
        "saved_posts" -> ChildRoutes.saved("posts")
        "my_posts" -> ChildRoutes.MY_POSTS
        "homes" -> ChildRoutes.MY_HOMES
        "add_home" -> ChildRoutes.ADD_HOME
        "tax_appeal" -> ChildRoutes.taxAppeal(null)
        "businesses" -> ChildRoutes.MY_BUSINESSES
        "add_business" -> ChildRoutes.CREATE_BUSINESS
        else -> null
    }

@Suppress("CyclomaticComplexMethod")
private fun homeRouteForGoTo(
    key: String,
    id: String,
): String? =
    when (key) {
        "home_invite" -> ChildRoutes.homeMembers(id, MembersTab.INVITE)
        "home_members" -> ChildRoutes.homeMembers(id)
        "pickup_days" -> ChildRoutes.placeDetail(id, PlaceDetailGroup.TODAY.slug)
        "home_tasks" -> ChildRoutes.homeTasks(id)
        "home_calendar" -> ChildRoutes.homeCalendar(id).takeIf { LaunchFeatures.householdExtras }
        "home_documents" -> ChildRoutes.homeDocs(id)
        "home_emergency" -> ChildRoutes.homeEmergency(id)
        "home_access" -> ChildRoutes.accessCodes(id, null)
        "home_guests" -> ChildRoutes.guestPasses(id)
        "home_maintenance" -> ChildRoutes.homeMaintenance(id)
        "home_bills" -> ChildRoutes.homeBills(id).takeIf { LaunchFeatures.householdExtras }
        "home_packages" -> ChildRoutes.homePackages(id).takeIf { LaunchFeatures.householdExtras }
        "home_pets" -> ChildRoutes.homePets(id).takeIf { LaunchFeatures.householdExtras }
        "home_polls" -> ChildRoutes.homePolls(id).takeIf { LaunchFeatures.householdExtras }
        "property_tax", "home_value" -> ChildRoutes.placeDetail(id, PlaceDetailGroup.MONEY.slug)
        "home_risk" -> ChildRoutes.placeDetail(id, PlaceDetailGroup.RISK.slug)
        "home_civic" -> ChildRoutes.placeDetail(id, PlaceDetailGroup.CIVIC.slug)
        "home_record" -> ChildRoutes.homeRecord(id)
        "verify_address" -> ChildRoutes.verifyResidency(id)
        "home_settings" -> ChildRoutes.homeSettings(id)
        "home_transfer" -> ChildRoutes.homeOwners(id)
        "home_tools" -> ChildRoutes.homeDashboard(id)
        "home_block" -> ChildRoutes.placeDetail(id, PlaceDetailGroup.BLOCK.slug)
        "home_seen" -> ChildRoutes.placePrivacyMirror(id)
        "home_notes" -> ChildRoutes.NEIGHBOR_INBOX
        "message_homes" -> ChildRoutes.neighborCompose(id, "")
        else -> null
    }

/** The link that opens it elsewhere: a tab, or a business's screen in Business Mode. */
private fun linkForGoTo(place: GoToPlaceDto): String? =
    when (place.key) {
        "today" -> "/today"
        "place" -> "/place"
        "pulse" -> "/feed"
        "plans" -> "/plans"
        "mail" -> "/mailbox"
        "assistant" -> "/assistant"
        else -> place.path.takeIf { place.businessId != null }
    }

/**
 * S2 — maps a universal-search result onto the route that opens it.
 * Mirrors iOS `HubTabRoot.route(forUniversalSearch:)`.
 *
 * Home rows come from `api/homes/discover`, which only returns
 * `public_preview` homes the viewer may not belong to. The home
 * dashboard falls back to the public profile for non-members, so it is
 * the correct landing surface for both cases.
 */
private fun routeForUniversalSearch(destination: UniversalSearchDestination): String =
    when (destination) {
        is UniversalSearchDestination.Task -> ChildRoutes.gigDetail(destination.gigId)
        is UniversalSearchDestination.Person -> ChildRoutes.publicProfile(destination.userId)
        is UniversalSearchDestination.Beacon -> ChildRoutes.beaconProfile(destination.handle)
        is UniversalSearchDestination.Business ->
            ChildRoutes.businessProfile(destination.businessId, source = BusinessBeaconSource.Search.key)
        is UniversalSearchDestination.BusinessListing -> ChildRoutes.businessMap(destination.place)
        is UniversalSearchDestination.Home -> ChildRoutes.homeDashboard(destination.homeId)
        is UniversalSearchDestination.Item ->
            ChildRoutes.businessProfile(
                destination.businessId,
                source = BusinessBeaconSource.GlobalSearch.key,
                opening =
                    StorefrontOpening(
                        itemId = destination.itemId,
                        bag = destination.orderable,
                        searchPlaceId = destination.placeId.takeIf { destination.orderable },
                    ),
            )
    }

/**
 * Two-letter initials derived from a display name. Falls back to `··`
 * when the input has no alphanumeric content so the chat header's avatar
 * still renders.
 */
private fun initialsFromName(name: String): String {
    val joined =
        name
            .split(" ")
            .take(2)
            .mapNotNull { it.firstOrNull()?.toString() }
            .joinToString("")
            .uppercase()
    return joined.ifEmpty { "··" }
}

/**
 * "Orders, bookings & rewards" (nav simplification spec 2.4) on [initial], or on the segment it picks; every segment
 * opens what its old screen opened.
 */
@Composable
private fun ActivityHub(
    navController: NavHostController,
    initial: ActivitySegment?,
    rewardsOn: Boolean,
) {
    ActivityHubScreen(
        routes =
            ActivityHubRoutes(
                onBack = { navController.popBackStack() },
                onOpenLink = { link -> DeepLinkRouter.handle(link) },
                onOpenBooking = { token -> navController.navigate(SchedulingRoutes.manageBooking(token)) },
                onOpenDispatch = { id -> navController.navigate(ChildRoutes.dispatch(id)) },
                onOpenItem = { id -> navController.navigate(ChildRoutes.item(id)) },
                onOpenOrder = { navController.navigate(ChildRoutes.orderTracker(it)) },
                onOpenBag = { navController.openBag(it) },
                onNavigate = { route -> navController.navigate(route) },
                onMessageBooked = { navController.openBookedBusinessChat(it) },
                onExplore = { navController.navigate(ChildRoutes.ORDER_BOOK_SHOP) },
                onPayOrRequest = { navController.navigate(ChildRoutes.WALLET) },
                onOpenAll = { navController.navigate(ChildRoutes.MY_ORDERS_ALL) },
            ),
        initial = initial,
        rewardsOn = rewardsOn,
    )
}

/** Where Crew Day's pages hand off to screens the app already has. */
private fun crewDayExternalRoutes(navController: NavHostController) =
    CrewDayExternalRoutes(
        openInvoice = { navController.navigate(ChildRoutes.invoiceDetail(it)) },
        openBusiness = { navController.navigate(ChildRoutes.businessProfile(it)) },
        openAddHome = { navController.navigate(ChildRoutes.ADD_HOME) },
        openPublish = { navController.navigate(ChildRoutes.editBusinessPage(it)) },
        openPayouts = { navController.navigate(ChildRoutes.businessPaymentsOwner(it)) },
        openEditProfile = { navController.navigate(ChildRoutes.EDIT_PROFILE) },
        askCrew = { businessId, name, words ->
            val chat = ChildRoutes.chatConversationFromPicker(businessId, name, initialsFromName(name), verified = false, locality = null)
            navController.navigate(ChildRoutes.withDraft(chat, words))
        },
        askPantopus = { navController.navigate(ChildRoutes.assistantThread(null, null, context = it, opening = "handed:words")) },
    )

/** The tab args: the business, the sub-tab, and Orders' order and Orders' and Catalog's owner for the bookings screens. */
private fun bizNavArgs(tab: BusinessTab) =
    listOf(navArgument(ChildRoutes.BUSINESS_OWNER_ID_KEY) { type = NavType.StringType }) +
        if (tab == BusinessTab.Home) {
            emptyList()
        } else {
            listOf(optionalStringNavArg(ChildRoutes.BIZ_SUB_KEY)) +
                (
                    if (tab == BusinessTab.Orders) {
                        listOf(optionalStringNavArg(BUSINESS_ORDERS_ORDER_KEY), optionalStringNavArg(SchedulingRoutes.ARG_WAITING))
                    } else {
                        emptyList()
                    }
                ) +
                (if (tab == BusinessTab.Orders || tab == BusinessTab.Catalog) schedulingOwnerNavArgs() else emptyList())
        }

/** Where a business link's `section` lands in Business Mode: a tab and sub-tab, and a screen over it ([over]). */
private data class BizLanding(
    val tab: BusinessTab,
    val sub: BusinessSub? = null,
    val over: String? = null,
)

/** Business links (`/app/businesses/:id/dashboard?tab=…`, notices) → Business Mode's tab + sub-tab (NAV-6). */
@Suppress("CyclomaticComplexMethod")
private fun bizLanding(section: String?): BizLanding =
    when (section) {
        "orders" -> BizLanding(BusinessTab.Orders, BusinessSub.Orders)
        "quotes" -> BizLanding(BusinessTab.Orders, BusinessSub.Quotes)
        "bookings" -> BizLanding(BusinessTab.Orders, BusinessSub.Bookings)
        "crew-days" -> BizLanding(BusinessTab.Orders, BusinessSub.CrewDays)
        "inbox" -> BizLanding(BusinessTab.Orders, BusinessSub.Inbox)
        "catalog" -> BizLanding(BusinessTab.Catalog, BusinessSub.Items)
        "locations" -> BizLanding(BusinessTab.Catalog, BusinessSub.Hours)
        "registers" -> BizLanding(BusinessTab.Catalog, BusinessSub.Registers)
        "money" -> BizLanding(BusinessTab.Money, BusinessSub.Money)
        "invoices" -> BizLanding(BusinessTab.Money, BusinessSub.Invoices)
        "payments" -> BizLanding(BusinessTab.Money, BusinessSub.Payments)
        "statement" -> BizLanding(BusinessTab.Money, BusinessSub.Money, over = "statement")
        "customers" -> BizLanding(BusinessTab.Customers, BusinessSub.Customers)
        "reviews" -> BizLanding(BusinessTab.Customers, BusinessSub.Reviews)
        // Mail & Offers is a screen over Loyalty & Offers.
        "loyalty", "mail-offers", "mail", "mail_offers" ->
            BizLanding(BusinessTab.Customers, BusinessSub.Loyalty, over = "mail".takeIf { section != "loyalty" })
        "insights" -> BizLanding(BusinessTab.Customers, BusinessSub.Insights)
        "legal", "file", "team", "pages", "activity", "settings", "profile" -> BizLanding(BusinessTab.Home, over = section)
        else -> BizLanding(BusinessTab.Home)
    }

/** The setup screen a link names, over Business Mode's Home (or Money, for the statement). */
private fun overRouteFor(
    businessId: String,
    over: String,
    name: String,
    opens: String? = null,
): String? =
    when (over) {
        "statement" -> ChildRoutes.businessStatement(businessId)
        "mail" -> MailOffersRoutes.businessMailOffers(businessId, name, opens)
        "legal" -> ChildRoutes.businessLegal(businessId)
        "file" -> ChildRoutes.businessFile(businessId)
        "team" -> ChildRoutes.businessTeam(businessId)
        "pages" -> ChildRoutes.businessPages(businessId)
        "activity" -> ChildRoutes.businessActivity(businessId)
        "settings" -> ChildRoutes.editBusinessPage(businessId)
        "profile" -> ChildRoutes.businessProfile(businessId)
        else -> null
    }

/**
 * One Business Mode tab root (spec 3.2): the business tint, ☰, the sub-tabs, and inside them the screens the app already
 * had (each under the same permission gate as its old route), so nothing they did is lost.
 */
@Suppress("LongParameterList", "LongMethod", "CyclomaticComplexMethod")
@Composable
private fun BusinessModeTab(
    navController: NavHostController,
    tab: BusinessTab,
    entry: NavBackStackEntry,
    business: NavigationDrawerSwitchTarget?,
    access: NavigationDrawerAccess?,
    /** The read of [access] failed; [onRetryAccess] reads it again. */
    accessFailed: Boolean,
    onRetryAccess: () -> Unit,
    pending: Int,
    /** Booking requests and quotes asked, as [onReadWaiting] (bookings, quotes: only where they may be opened) last read. */
    waiting: BusinessWaiting,
    onReadWaiting: (Boolean, Boolean) -> Unit,
    moments: Boolean,
    onOpenMenu: () -> Unit,
    onOpenTab: (BusinessTab, BusinessSub?) -> Unit,
) {
    val businessId = entry.arguments?.getString(ChildRoutes.BUSINESS_OWNER_ID_KEY).orEmpty()
    // Registers stay away where the server doesn't know them. Asked each time Catalog opens, so they come once it does.
    val registers: PosReturnViewModel = hiltViewModel()
    val withoutRegisters by registers.without.collectAsStateWithLifecycle()
    val subs = tab.subs(access).filter { it != BusinessSub.Registers || businessId !in withoutRegisters }
    val asksRegisters = BusinessSub.Registers in tab.subs(access)
    LaunchedEffect(businessId, asksRegisters) { if (asksRegisters) registers.look(businessId) }
    var picked by rememberSaveable { mutableStateOf(entry.arguments?.getString(ChildRoutes.BIZ_SUB_KEY)) }
    val sub = BusinessSub.of(tab, picked)?.takeIf { it in subs } ?: subs.landing()
    val home: () -> Unit = { onOpenTab(BusinessTab.Home, null) }
    // A tab this person may not open (a link to Money for counter staff): Home, never a page that only says no.
    if (tab != BusinessTab.Home && access != null && subs.isEmpty()) {
        LaunchedEffect(tab) { home() }
        return
    }
    // Back on a tab other than Home goes Home; on Home it leaves the app, as on a first tab.
    val activity = androidx.compose.ui.platform.LocalContext.current.findActivity()
    androidx.activity.compose.BackHandler {
        if (tab == BusinessTab.Home) activity?.moveTaskToBack(true) else home()
    }
    val openRoom: (String, String) -> Unit = { roomId, name ->
        navController.navigate(
            ChildRoutes.chatConversationRoom(
                roomId = roomId,
                displayName = name,
                initials = initialsFromName(name),
                verified = false,
                asBusinessUserId = businessId,
            ),
        )
    }
    // Home's lines and the Orders tab's numbers: read once the page is up and on every return (lead rulings L21, L28).
    val answers = if (access != null && (tab == BusinessTab.Home || tab == BusinessTab.Orders)) BusinessTab.Orders.subs(access) else null
    val readWaiting by rememberUpdatedState(onReadWaiting)
    LifecycleResumeEffect(businessId, answers) {
        answers?.let { readWaiting(BusinessSub.Bookings in it, BusinessSub.Quotes in it) }
        onPauseOrDispose { }
    }
    BusinessTabScaffold(
        businessName = business?.title ?: "Your business",
        subtitle =
            when (tab) {
                BusinessTab.Home -> "Business"
                BusinessTab.Catalog -> catalogTitle(business?.categories.orEmpty())
                else -> tab.label
            },
        onOpenMenu = onOpenMenu,
        tab = tab,
        subs = if (access == null) emptyList() else subs,
        counts =
            if (tab == BusinessTab.Orders) {
                mapOf(BusinessSub.Orders to pending, BusinessSub.Bookings to waiting.bookings, BusinessSub.Quotes to waiting.quotes)
            } else {
                emptyMap()
            },
        selected = sub,
        onSelect = { picked = it.key },
        // No page to show while it isn't published; the menu says so.
        actions =
            listOf(
                BusinessHeaderAction(PantopusIcon.ExternalLink, "View public page", "businessTab.publicPage") {
                    navController.navigate(ChildRoutes.businessProfile(businessId))
                },
            ).filter { access?.isPublished != false },
    ) {
        // Business Mode itself didn't load: a worker still reaches what this phone keeps of Crew Day's work.
        val kept: @Composable () -> Unit = {
            if (access == null && accessFailed) {
                CrewDayKeptWork(businessId, onOpen = { navController.navigate(CrewDayRoutes.crewList(businessId)) })
            }
        }
        if (tab == BusinessTab.Home) {
            Column {
                kept()
                BusinessModeHome(navController, businessId, business?.title, access, pending, waiting, moments, onOpenTab)
            }
            return@BusinessTabScaffold
        }
        // Until the access read answers, the sub-tab isn't known yet: a skeleton rather than the wrong one.
        if (access == null) {
            if (accessFailed) {
                Column {
                    kept()
                    ErrorState(onRetry = onRetryAccess)
                }
            } else {
                BusinessTabLoading()
            }
            return@BusinessTabScaffold
        }
        when (sub) {
            null -> Unit
            BusinessSub.Orders ->
                BusinessAccessGate(
                    title = "Orders",
                    refusal = "You don't have permission to work this business's orders.",
                    allows = { it.allows(BusinessPermission.ORDERS_MANAGE) },
                    onBack = home,
                ) { gate ->
                    BusinessOrdersScreen(
                        onBack = home,
                        onOpenPayments =
                            ({ navController.navigate(ChildRoutes.businessPaymentsOwner(businessId)) }).takeIf { gate.canOpenPayments },
                    )
                }
            BusinessSub.Bookings -> BookingsInboxScreen(onBack = home, onNavigate = { route -> navController.navigate(route) })
            BusinessSub.CrewDays -> CrewDaysTab(crewDaysTabActions(navController, crewDayExternalRoutes(navController), onBack = home))
            BusinessSub.Quotes ->
                BusinessQuotesListScreen(
                    onBack = home,
                    onOpenRequest = { id -> navController.navigate(ChildRoutes.dispatch(id, businessId)) },
                    onOpenLocal = { navController.navigate(it) },
                    onOpenRoom = openRoom,
                )
            BusinessSub.Inbox ->
                BusinessInboxScreen(
                    onBack = home,
                    onOpenRoom = { roomId, name, _ -> openRoom(roomId, name) },
                    onOpenPost = { postId -> navController.navigate(ChildRoutes.pulsePost(postId)) },
                    onVerify = { navController.navigate(ChildRoutes.businessLegal(businessId)) },
                )
            BusinessSub.Items ->
                BusinessCatalogScreen(
                    onBack = home,
                    onFixBooking = { fix -> navController.navigate(ChildRoutes.fixingBooking(businessId, fix)) },
                    onNavigate = { route -> navController.navigate(route) },
                )
            BusinessSub.Hours ->
                Column(modifier = Modifier.fillMaxSize()) {
                    // Booking setup (services, the team's hours, packages, rules) is its own screen, one tap from here.
                    if (NavigationDrawerDestination.BusinessBookingSetup.showsIn(access)) {
                        BusinessLinkRow("Booking setup", "Services, team hours, packages and rules", "businessTab.bookingSetup") {
                            navController.navigate(SchedulingRoutes.hub(SchedulingRoutes.OWNER_KIND_BUSINESS, businessId))
                        }
                    }
                    OrderingSettingsRow()
                    if (access.business("quotes.manage")) {
                        LocalRequestsRow { navController.navigate(LocalRequestPages.settings(businessId)) }
                    }
                    if (NavigationDrawerDestination.BusinessLocations.showsIn(access)) {
                        Box(Modifier.weight(1f)) {
                            BusinessLocationsScreen(
                                onBack = home,
                                onOpenLocation = { id -> navController.navigate(ChildRoutes.businessLocationEditor(businessId, id)) },
                            )
                        }
                    }
                }
            BusinessSub.Registers ->
                BusinessScrollPane {
                    app.pantopus.android.ui.screens.businesses.catalog.importer.BusinessPosPanel(
                        viewModel = hiltViewModel(),
                        canManage = access.business("catalog.manage"),
                        onOpenPayments = { navController.navigate(ChildRoutes.businessPaymentsOwner(businessId)) },
                    )
                }
            BusinessSub.Money ->
                BusinessAccessGate(
                    title = "Money",
                    refusal = "You don't have permission to see this business's money.",
                    allows = { it.canOpenMoney },
                    onBack = home,
                    onRefused = BusinessPaymentWanted::clear,
                ) { gate ->
                    BusinessMoneyScreen(
                        canOpenPayouts = gate.canOpenPayments,
                        onBack = home,
                        onOpenInvoices = { navController.navigate(ChildRoutes.businessInvoicesOwner(businessId)) },
                        onOpenStatement = { navController.navigate(ChildRoutes.businessStatement(businessId)) },
                        onOpenCustomers = { onOpenTab(BusinessTab.Customers, BusinessSub.Customers) },
                        onOpenPayouts = { navController.navigate(ChildRoutes.businessPaymentsOwner(businessId)) },
                    )
                }
            BusinessSub.Invoices ->
                BusinessAccessGate(
                    title = "Invoices",
                    refusal = "You don't have permission to see this business's invoices.",
                    allows = { it.canOpenInvoices },
                    onBack = home,
                ) { gate ->
                    BusinessInvoicesScreen(
                        onBack = home,
                        canManage = gate.allows(BusinessPermission.FINANCE_MANAGE),
                        canOpenPayouts = gate.canOpenPayments,
                        onOpenPayouts = { navController.navigate(ChildRoutes.businessPaymentsOwner(businessId)) },
                    )
                }
            BusinessSub.Payments ->
                BusinessAccessGate(
                    title = "Payments",
                    refusal = "Only an owner can manage this business's payments.",
                    allows = { it.canOpenPayments },
                    onBack = home,
                ) { BusinessPaymentsScreen(onBack = home) }
            BusinessSub.Customers ->
                BusinessAccessGate(
                    title = "People you know",
                    refusal = "You don't have permission to see this business's customers.",
                    allows = { it.allows(BusinessPermission.INSIGHTS_VIEW) },
                    onBack = home,
                ) { gate ->
                    BusinessCustomersScreen(
                        canOpenPayouts = gate.canOpenPayments,
                        onBack = home,
                        onOpenPayouts = { navController.navigate(ChildRoutes.businessPaymentsOwner(businessId)) },
                        canEditMeta =
                            gate.allows(BusinessPermission.INSIGHTS_VIEW) &&
                                (gate.allows(BusinessPermission.INBOX_REPLY) || gate.isOwner || gate.roleBase == "admin"),
                        canMessage = gate.allows(BusinessPermission.INBOX_REPLY) || gate.isOwner,
                        onOpenChat = openRoom,
                    )
                }
            BusinessSub.Reviews ->
                BusinessAccessGate(
                    title = "Reviews",
                    refusal = "You don't have permission to see this business's reviews.",
                    allows = { it.allows(BusinessPermission.REVIEWS_VIEW) },
                    onBack = home,
                ) { gate ->
                    BusinessReviewsScreen(
                        businessName = business?.title ?: "Your business",
                        canReply = gate.allows(BusinessPermission.REVIEWS_RESPOND),
                    )
                }
            BusinessSub.Insights -> BusinessOwnerRoute(navController, businessId, OwnerSection.Insights, onBack = home, tabs = onOpenTab)
            BusinessSub.Loyalty -> {
                var scanningCoupon by rememberSaveable { mutableStateOf(false) }
                if (scanningCoupon) {
                    ScanCouponSheet(
                        viewModel = hiltViewModel(),
                        businessName = business?.title.orEmpty(),
                        onDismiss = { scanningCoupon = false },
                    )
                }
                Column(modifier = Modifier.fillMaxSize()) {
                    if (NavigationDrawerDestination.BusinessMailOffers.showsIn(access)) {
                        BusinessLinkRow("Mail & Offers", "Campaigns and the offers people saved", "businessTab.mailOffers") {
                            navController.navigate(MailOffersRoutes.businessMailOffers(businessId, business?.title.orEmpty()))
                        }
                    }
                    if (NavigationDrawerDestination.BusinessScanCoupon.showsIn(access)) {
                        BusinessLinkRow("Scan coupon", "Redeem a customer's mail coupon at the counter", "businessTab.scanCoupon") {
                            scanningCoupon = true
                        }
                    }
                    if (NavigationDrawerDestination.BusinessPunchCard.showsIn(access)) {
                        Box(Modifier.weight(1f)) {
                            BusinessAccessGate(
                                title = "Punch card",
                                refusal = "You don't have permission to see this business's punch card.",
                                allows = { it.allows(BusinessPermission.CATALOG_VIEW) || it.allows(BusinessPermission.ORDERS_MANAGE) },
                                onBack = home,
                            ) { gate -> BusinessLoyaltyScreen(onBack = home, canEdit = gate.allows(BusinessPermission.CATALOG_MANAGE)) }
                        }
                    }
                }
            }
        }
    }
}

/** Business Mode's Home: [BusinessHome]'s command center over the business's dashboard. */
@Suppress("LongParameterList")
@Composable
private fun BusinessModeHome(
    navController: NavHostController,
    businessId: String,
    businessName: String?,
    access: NavigationDrawerAccess?,
    pending: Int,
    waiting: BusinessWaiting,
    moments: Boolean,
    onOpenTab: (BusinessTab, BusinessSub?) -> Unit,
) {
    val asks: BusinessAskViewModel = hiltViewModel()
    val canAsk by asks.canAsk.collectAsStateWithLifecycle()
    // "Post a Moment" shows where the dashboard's own "Share a Business Moment" does: a storefront the person may post for.
    val momentOptions: app.pantopus.android.ui.screens.businesses.owner_dashboard.OwnerMomentEntryViewModel = hiltViewModel()
    val storefronts by momentOptions.storefronts.collectAsStateWithLifecycle()
    LaunchedEffect(businessId) { momentOptions.refresh() }
    val routes =
        BusinessHomeRoutes(
            onOpenTab = onOpenTab,
            onOpenBookingRequests = {
                navController.openBizTab(businessId, BusinessTab.Orders, BusinessSub.Bookings, waiting = true)
            },
            onPostMoment =
                ({ navController.navigate(MomentsRoutes.composeAsBusiness(businessId)) }).takeIf { moments && storefronts.isNotEmpty() },
            onOpenPayouts = { navController.navigate(ChildRoutes.businessPaymentsOwner(businessId)) },
            onOpenOrder = { navController.openBizTab(businessId, BusinessTab.Orders, BusinessSub.Orders, orderId = it) },
            onOpenTables = { navController.navigate(TablePages.cafe(businessId, it)) },
            onAsk =
                businessName?.takeIf { canAsk }?.let { name ->
                    { navController.navigate(ChildRoutes.askPantopus(AIScreenContext.business(businessId, name))) }
                },
        )
    BusinessHome(businessId = businessId, access = access, newOrders = pending, waiting = waiting, routes = routes) {
        BusinessOwnerRoute(navController, businessId, onBack = {}, tabs = onOpenTab)
    }
}

/** What a business link needs from Business Mode, read when the link is handled (it is declared before the switcher). */
private class BizLinkHolder {
    /** The person's Homes and Businesses as they are read, also while the app isn't in front. */
    var lists: StateFlow<NavigationDrawerSwitcherState>? = null
    var open: ((NavigationDrawerSwitchTarget, BusinessTab, BusinessSub?, String?) -> Unit)? = null

    /**
     * The person's business [id] for a business link. On a cold start (a "New order" push) the link waits a moment for
     * their businesses to be read. Past that, or on a failed read, it opens in Business Mode all the same: that asks the
     * server itself what the person may open, and goes back to Personal where it is nothing. Null, and the link opens as
     * before, for a business that isn't theirs, and from a card in a chat, whose Back returns to the chat.
     */
    suspend fun business(id: String): NavigationDrawerSwitchTarget? {
        val lists = lists ?: return null
        withTimeoutOrNull(BIZ_LINK_WAIT_MS) { lists.first { it.businessesLoaded } }
        val now = lists.value
        if (!now.businessesLoaded && !DeepLinkRouter.pendingFromChat) return NavigationDrawerSwitchTarget.unread(id)
        return now.businesses.firstOrNull { it.id == id }
    }

    /** Reads the person's Homes and Businesses again. */
    var refresh: (() -> Unit)? = null

    /** The person's business [id]; one made a moment ago is in the list only after it is read again. */
    suspend fun find(id: String): NavigationDrawerSwitchTarget? {
        val lists = lists ?: return null
        lists.value.businesses.firstOrNull { it.id == id }?.let { return it }
        refresh?.invoke()
        val found = lists.mapNotNull { now -> now.businesses.firstOrNull { it.id == id } }
        return withTimeoutOrNull(BIZ_LINK_WAIT_MS) { found.first() }
    }

    /** Opens Business Mode on its Home; false where it can't, and the caller opens the business's older page. */
    fun openHome(target: NavigationDrawerSwitchTarget?): Boolean {
        val open = open ?: return false
        open(target ?: return false, BusinessTab.Home, null, null)
        return true
    }

    suspend fun openHome(id: String): Boolean = openHome(find(id))

    /** Out of Business Mode for a personal link or push from outside the app. */
    var leave: (() -> Unit)? = null

    /** This launch doesn't open the kept business again; it stays the one kept (L36). */
    var stayPersonal: (() -> Unit)? = null

    /** The business's tabs are open, under whatever is on top. */
    var tabsOpen: () -> Boolean = { false }

    /** A launch kept in Business Mode has opened it again, or won't: until then its access is being read. */
    var settled by mutableStateOf(true)

    /**
     * True when a chat link opens over Business Mode: its tabs are open, or this launch was kept there and opens them
     * once the access read says the person still may. Past [BIZ_LINK_WAIT_MS], or on a failed read, this launch is
     * Personal and the chat opens there.
     */
    suspend fun underChat(): Boolean {
        if (!tabsOpen() && !settled) {
            withTimeoutOrNull(BIZ_LINK_WAIT_MS) { snapshotFlow { settled }.first { it } } ?: stayPersonal?.invoke()
        }
        return tabsOpen()
    }
}

/** How long the menu waits for a picked Home's overview before it takes the person to have left it. */
private const val HOME_MENU_SETTLE_MS = 600L

private const val BIZ_LINK_WAIT_MS = 4_000L

/** A chat, with a person or the assistant: the one personal link that opens over Business Mode (lead ruling L18, 2026-12-21). */
private fun DeepLinkRouter.Destination.opensOverBusiness(): Boolean =
    this is DeepLinkRouter.Destination.Assistant || (this is DeepLinkRouter.Destination.Conversation && id.isNotBlank())

/**
 * True for a personal link: everything but a chat ([opensOverBusiness]), a business's own screens (they open in Business
 * Mode) and the sign-in stack's links (reset, verify, join), which never open a screen here.
 */
private fun DeepLinkRouter.Destination.leavesBusinessMode(): Boolean =
    when (this) {
        is DeepLinkRouter.Destination.Conversation, is DeepLinkRouter.Destination.Assistant -> !opensOverBusiness()
        is DeepLinkRouter.Destination.BusinessOwner,
        is DeepLinkRouter.Destination.BusinessTables,
        is DeepLinkRouter.Destination.BusinessOrder,
        is DeepLinkRouter.Destination.CrewDayBoard,
        is DeepLinkRouter.Destination.DispatchCrewDay,
        is DeepLinkRouter.Destination.BusinessConversation,
        is DeepLinkRouter.Destination.PosConnected,
        is DeepLinkRouter.Destination.EditBusinessPage,
        is DeepLinkRouter.Destination.ResetPassword,
        is DeepLinkRouter.Destination.VerifyEmail,
        is DeepLinkRouter.Destination.JoinInvite,
        -> false
        is DeepLinkRouter.Destination.Dispatch -> businessId == null
        else -> true
    }

/** The words a search opens on, when a saved search opened it. */
private val searchWordsArgument =
    listOf(
        navArgument(ChildRoutes.SEARCH_WORDS_KEY) {
            type = NavType.StringType
            nullable = true
            defaultValue = null
        },
    )

/** Its business's page, at the product or service itself. */
private fun savedProductRoute(item: SavedItemDto): String? =
    item.businessId?.let { ChildRoutes.businessProfile(it, opening = StorefrontOpening(itemId = item.id, marksItem = true)) }

private fun savedPlaceRoute(item: SavedItemDto): String? =
    item.latitude?.let { latitude ->
        item.longitude?.let { longitude -> ChildRoutes.explore(latitude, longitude, item.title) }
    }

/** What a row of Saved opens: its own page over the list, so Back returns to it. */
private fun NavHostController.openSaved(item: SavedItemDto) {
    val route =
        when (item.kind) {
            "post" -> ChildRoutes.pulsePost(item.id)
            "plan" -> PlansRoutes.plan(item.id)
            "task" -> ChildRoutes.gigDetail(item.id)
            "item" -> ChildRoutes.listingDetail(item.id)
            "product" -> savedProductRoute(item)
            "business" -> ChildRoutes.businessProfile(item.id)
            "offer" ->
                item.deliveryId?.let { MailOffersRoutes.offer(it, null) }
                    ?: item.businessId?.let { ChildRoutes.businessProfile(it) }
            "place" -> savedPlaceRoute(item)
            "task_search" -> ChildRoutes.gigSearch(item.query.orEmpty())
            "item_search" -> ItemSearchRoute.path(item.query, item.filters)
            else -> null
        }
    route?.let { navigate(it) }
}
