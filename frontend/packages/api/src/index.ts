// ============================================================
// API PACKAGE - MAIN EXPORT
// Central export for all API endpoints and client utilities
// ============================================================

// Export client utilities
export {
  default as apiClient,
  getAuthToken,
  getApiBaseUrl,
  fetchAuthHeaders,
  hasActiveSession,
  setAuthToken,
  setRefreshToken,
  getRefreshToken,
  clearAuthToken,
  applyAuthSession,
  clearAuthSession,
  refreshAuthSession,
  setTokenCache,
  onTokenChange,
  AUTH_SESSION_CHANGE_KEY,
  authSessionMarker,
  configureApiClient,
  accountDeletion,
  apiRequest,
  get,
  post,
  put,
  del,
  uploadFile,
} from './client';
export { PROFILE_PARTS, PROFILE_PARTS_HEADER } from './endpoints/profileParts';

// Export types
export type { TokenStorage, AuthSessionUpdate, AuthRefreshResult, AuthClientEvent } from './client';

// Export all endpoints as namespaces
export * as auth from './endpoints/auth';
export type { LogoutScope, LogoutOptions, ReauthenticateResponse } from './endpoints/auth';
export * as authDevices from './endpoints/authDevices';   // Persistent login — devices / sessions / step-up (/api/auth)
export type {
  AuthDeviceSummary,
  AuthSessionSummary,
  AuthSecurityEvent,
  AuthDevicesResponse,
  SecurityPrefs,
  StepUpPurpose,
  StepUpMethod,
  StepUpResponse,
  StepUpRequiredBody,
  DeviceTrustLevel,
  SessionContext,
} from './endpoints/authDevices';
export * as users from './endpoints/users';
export type { UsernameAvailability } from './endpoints/users';
export * as accountPhone from './endpoints/accountPhone'; // Proving your own phone number with a code (Phase C1)
export * as gigs from './endpoints/gigs';
export * as homes from './endpoints/homes';
export type { MyHome, MyHomeOccupancy } from './endpoints/homes';
export * as chat from './endpoints/chat';
export * as calls from './endpoints/calls'; // Voice calls between two people
export * as files from './endpoints/files';
export * as mailbox from './endpoints/mailbox';
export * as mailboxV2 from './endpoints/mailboxV2';
export * as mailboxV2P2 from './endpoints/mailboxV2Phase2';
export * as mailboxV2P3 from './endpoints/mailboxV2Phase3';
export * as payments from './endpoints/payments';
export * as geo from './endpoints/geo';
export type { GeoSuggestion } from './endpoints/geo';
export * as bids from './endpoints/bids';
export * as homeProfile from './endpoints/homeProfile';
export * as taxAppeal from './endpoints/taxAppeal';
export * as notifications from './endpoints/notifications';
export * as homeIam from './endpoints/homeIam';
export * as upload from './endpoints/upload';       // NEW
export * as reviews from './endpoints/reviews';     // NEW
export * as moments from './endpoints/moments';
export * as penNames from './endpoints/penNames';       // Made-up names for Pulse posts and replies
export type { PenNameMe, OwnPenName, PenNameCard as PenNameCardData, PenNameCheck, PenNameRefusal } from './endpoints/penNames';
export * as posts from './endpoints/posts';                 // Scoped feeds & posts
export * as plans from './endpoints/plans';
export * as tableRequests from './endpoints/tableRequests'; // Asking a café for a table, and its answers (contract 15; off unless the server says)
export * as homeAway from './endpoints/homeAway'; // Home while you're away (contract 16; off unless the server says)
export * as planMessages from './endpoints/planMessages'; // Telling a plan's group about the forecast (contract 15; off unless the server says)
export * as support from './endpoints/support'; // Writing to the team
export * as businesses from './endpoints/businesses';       // Business profiles
export * as storefrontOrders from './endpoints/storefrontOrders'; // Ordering from a business's page, and its order queue (Wave D)
export * as loyalty from './endpoints/loyalty'; // A business's punch card, and the cards a person has (Phase C1)
export * as giftCards from './endpoints/giftCards'; // Gift cards for one business: buy, claim, list (Phase C1; off unless the server says)
export * as catalogImport from './endpoints/catalogImport'; // Bringing a catalog in: website, photos or PDF, CSV, starter lists (Wave D)
export * as posSync from './endpoints/posSync'; // Square, Shopify and Stripe Products kept in step (Wave D)
export * as businessMoney from './endpoints/businessMoney'; // Invoices, pay-links, counter QR, refunds, statement, customers (Wave A)
export * as mailCoupons from './endpoints/mailCoupons'; // Local Offers: timed reads, coupons, the in-store QR, the staff scanner (Wave E)
export * as mailCampaigns from './endpoints/mailCampaigns'; // Mail campaign drafts and reach, the Local Offers shelf, household offer settings (Wave E)
export type { MailCampaign, MailCampaignInput, MailCampaignPatch, ReachEstimate, LocalOffersShelf, LocalOfferItem, HomeMailPreferences, HomeMailPreferencesPatch, DismissOfferResult } from './endpoints/mailCampaigns';
export * as mailCampaignMoney from './endpoints/mailCampaignMoney'; // Wave E: fund, pause, end and metrics of a mail campaign; the Earn summary
export * as money from './endpoints/money'; // The request card in a chat, "To pay", money between two people (money loop)
export * as businessQuotes from './endpoints/businessQuotes'; // A business's quotes in chat (Wave C)
export * as localRequests from './endpoints/localRequests'; // New public tasks shown to a business to quote
export * as dispatch from './endpoints/dispatch'; // "What do you need?": private quotes from 2–3 businesses, rebook, approve, confirm (Track A; off unless the server says)
export * as crewDays from './endpoints/crewDays'; // Crew Day: a street's invitation, private bookings with or without an account, the crew's route
export * as dispatchGoods from './endpoints/dispatchGoods'; // Selling, lending, giving away and renting things nearby, Demand Watch (Track A 2C; off unless the server says)
export * as businessReviews from './endpoints/businessReviews'; // Reviews of a business by people who paid it (Wave C)
export * as businessIam from './endpoints/businessIam';     // Business IAM
export * as guestCheckout from './endpoints/guestCheckout'; // Paying a business without an account, and saving it to one later (Phase A)
export * as customerTransactions from './endpoints/customerTransactions'; // Everything someone has with businesses, and its receipts (Phase A)
export * as publicBusinesses from './endpoints/publicBusinesses'; // The public directory (Phase A; launch key business_directory)
export * as wallet from './endpoints/wallet';               // Wallet/balance
export * as insights from './endpoints/insights';           // A person's own insights: money, posts, Moments, plans, listings, tasks
export * as relationships from './endpoints/relationships'; // Trust graph (connections)
export * as blocks from './endpoints/blocks';               // N04 — personal blocks (UserBlock), the DM admission contract
export type { BlockedUser } from './endpoints/blocks';
export * as professional from './endpoints/professional';   // Professional mode
export * as hub from './endpoints/hub';                     // Hub (Mission Control)
export * as location from './endpoints/location';           // Viewing Location
export * as listings from './endpoints/listings';           // Marketplace Listings
export * as savedPlaces from './endpoints/savedPlaces';    // Saved Places
export * as saved from './endpoints/saved';                // Everything a person saved, in one list
export * as goTo from './endpoints/goTo';                  // The screens a search asks for
export * as aroundYou from './endpoints/aroundYou';        // Around you Magazine, Story Reader, topic mutes
export type {
  StoryTopicId, MagazineTopicId, StoryGeoTier, StoryRightsTier, StoryBriefStatus, StorySourceAccess, StoryHero,
  StoryMediaVideo, StoryActionItem, StoryReaction, StoryCard, MagazineTopic, MagazineAlert, MagazineUpcoming,
  AroundYouMagazine, StoryBrief, StoryTimelineEntry, StorySource, StoryDetail, AroundYouPreferences,
  SourceFeedbackReason, LocalBrief, PublicStoryComment, PublicNewsStory, PublicNewsHub, PublicNewsSitemap,
  PublicNewsSitemapStory, PublicNewsSitemapHub, StoryThumbnail,
} from './endpoints/aroundYou';
export type {
  AreaToday, TodayArea, AroundYou, AroundYouSection, AroundYouItem, AroundYouList, AroundYouListPage, AroundYouListQuery,
} from './endpoints/savedPlaces';
export type { GoToPlace } from './endpoints/goTo';
export type { RelationshipAction, RelationshipCommand, RelationshipReceipt, RelationshipReview, RelationshipResponse } from './endpoints/homeOwnership';
export type { ResidencyReviewAction, ResidencyReviewRole, ResidencyReviewCommand, ResidencyReviewReceipt, ResidencyReview, ResidencyReviewResponse } from './endpoints/homes';
export * as homeOwnership from './endpoints/homeOwnership'; // Home Ownership (claims, owners, quorum, disputes)
export * as homeGuest from './endpoints/homeGuest';         // Public guest pass & shared resource views
export * as admin from './endpoints/admin';                 // Platform admin
export * as planComparison from './endpoints/planComparison'; // Admins: Core, Growth and Pro beside a business's month
export * as addressValidation from './endpoints/addressValidation'; // Address validation pipeline
export * as landlord from './endpoints/landlord';                  // Landlord portal
export * as tenant from './endpoints/tenant';                      // Tenant landlord verification flow
export * as businessSeats from './endpoints/businessSeats';        // Identity Firewall — Seat management
export * as privacy from './endpoints/privacy';                    // Identity Firewall — Privacy & blocks
export * as localProfiles from './endpoints/localProfiles';        // Identity Firewall — Local Profile
export * as personas from './endpoints/personas';                  // Identity Firewall — Audience Profile
export type { MembershipStats } from './endpoints/personas';
export * as personaTiers from './endpoints/personaTiers';          // P1.5 — Audience Profile tier CRUD
export * as personaPayments from './endpoints/personaPayments';    // P1.7 — Stripe Connect onboarding
export * as personaDms from './endpoints/personaDms';              // P1.12 — Persona DM threads + messages
export type {
  PersonaDmThreadSummary,
  PersonaDmThreadDetail,
  PersonaDmMessage,
  ReplyPolicy,
  ReplyPolicyStatus,
} from './endpoints/personaDms';
export * as personaMembership from './endpoints/personaMembership'; // P1.13 — fan membership lifecycle
export type { FanMembershipPayload } from './endpoints/personaMembership';
export * as personaBlocks from './endpoints/personaBlocks';        // P1.14 — creator-driven blocks
export type { PersonaBlockSummary, PersonaBlockSource } from './endpoints/personaBlocks';
export * as identitySearch from './endpoints/identitySearch';      // Identity Firewall — Profile-safe search
export * as broadcast from './endpoints/broadcast';                // Identity Firewall — Broadcast
export * as identityCenter from './endpoints/identityCenter';      // Identity Firewall — Identity Center
export * as featureFlags from './endpoints/featureFlags';          // P0.8 — Feature flag visibility
export * as deals from './endpoints/deals';                        // The deal agent: what a job includes, Compare bids, instructions (off unless the server says)
export * as homeSearches from './endpoints/homeSearches';          // A search for an item shared with the people one lives with (off unless the server says)
export * as privateItems from './endpoints/privateItems';          // Private matches beside public listings: one inbox, who can see it (off unless the server says)
export * as dealItems from './endpoints/dealItems';                // The deal agent for buying and selling: facts, offers with a day and an hour, one question for everyone (off unless the server says)
export * as dealHolds from './endpoints/dealHolds';              // The deal agent, phase 5C: one automatic hold for one search (off unless the server says)
export * as dealLearning from './endpoints/dealLearning';        // The deal agent, phase 6: what Pantopus may learn from, a suggestion, one preference (off unless the server says)
export * as magicTask from './endpoints/magicTask';                // Magic Task — AI-powered task posting
export * as gigRequests from './endpoints/gigRequests';            // Asking a past helper again, in private
export * as ai from './endpoints/ai';                              // AI Agent — chat, drafts, place brief
export * as mailCompose from './endpoints/mailCompose';            // Mail Compose — four-moment flow
export * as chatItems from './endpoints/chatItems';                // Anything Pantopus in a chat
export * as linkPreview from './endpoints/linkPreview';            // Link preview (OG metadata)
export * as supportTrains from './endpoints/supportTrains';        // Support Train (activities)
export * as scheduling from './endpoints/scheduling';              // Calendarly scheduling (host)
export * as publicBooking from './endpoints/publicBooking';        // Calendarly public booking flow
export * as serviceBooking from './endpoints/serviceBooking';      // "Book online" on a business's service (Wave C)
export type { BookingListParams } from './endpoints/scheduling';

// Also export individual endpoint functions for convenience
export { login, register, logout, getAuthMethods, updatePassword, reauthenticate } from './endpoints/auth';
export { getProfile, getProfileById, getProfileByUsername, getMyProfile, updateProfile, sendSignals, getInviteCode, getMonthlyReceipt, getInviteProgress } from './endpoints/users';
export { getGigs, getGig, getGigById, createGig, createGigV2, getGigsInBounds, placeBid, getBrowseSections, dismissGig, undismissGig, getHiddenCategories, hideCategory, unhideCategory, getGigPriceBenchmark, getRebookableGigs } from './endpoints/gigs';
export { getHomes, attachToHome, detachFromHome } from './endpoints/homes';
export { getChatRooms, getBusinessChatRooms, sendMessage, markMessagesAsRead, markMessagesAsReadForIdentity, getConversationMessages, markConversationAsRead } from './endpoints/chat';
export { uploadProfilePicture, uploadPortfolio, getPortfolio } from './endpoints/files';
export { getMailbox, markMailAsRead, createAdCampaign } from './endpoints/mailbox';
export type { DeletedMail, CardSignature, CardMediaRef, CardPhoto, CardVoice, CardExchange, CardExchangePage, CardReplySummary, CardReplyBody, HolidayCards, CardEnvelope, CardFrame, CardKind, CardSheetList, CardShape, SheetKind, SheetLater, HolidayCardDesign, HolidayCardCollection, HolidayCardArrival, HolidayCardArrivalsFor, HolidayCardNoteIdea, HolidayCardPreview, HolidayCardList, HolidayCardListLine, HolidayCardListPreview, HolidayCardListResult, SentHolidayCard, SentPiece, SentPieceDetail, SentTrailStep, WaitingHolidayCard, CardTravel, CardTravelPostmark, CardTown, PassOnBody, PassOnPreview, CardJourney, CardJourneyStop, CardJourneyGoal } from './endpoints/mailbox';
export { getBalance, createPaymentIntent, requestPayout } from './endpoints/payments';
export {
  uploadGigMedia,
  uploadGigQuestionMedia,
  uploadGigCompletionMedia,
  getGigMedia,
  deleteGigMedia,
  uploadHomeTaskMedia,
  getHomeTaskMedia,
  downloadHomeTaskMedia,
  deleteHomeTaskMedia,
  uploadChatMedia,
  uploadOwnershipEvidence,
  uploadPostMedia,
  uploadLivePhoto,
  uploadCommentMedia,
  uploadListingMedia,
  deleteListingMedia,
  uploadMailAttachments,
  uploadPersonaMedia,
} from './endpoints/upload';  // NEW
export type { HomeTaskMedia } from './endpoints/upload';
export { createReview, getUserReviews, getGigReviews, getPendingReviews } from './endpoints/reviews';   // NEW
export { createBusiness, getMyBusinesses, getBusiness, getBusinessDashboard, updateBusiness, getVerificationStatus, selfAttest, uploadVerificationEvidence, reviewVerificationEvidence, getFoundingOfferStatus, claimFoundingOffer } from './endpoints/businesses';
export { getMyBusinessAccess, getTeamMembers, addTeamMember } from './endpoints/businessIam';
export { getHomeBusinessLinks, searchBusinesses, linkBusiness, removeBusinessLink, getHomePets, createHomePet, updateHomePet, deleteHomePet, getHomePolls, createHomePoll, voteOnPoll, updateHomePoll, getHomeActivity, getHomeSettings, updateHomeSettings, enableLockdown, disableLockdown, transferAdmin, getHomeHealthScore, getSeasonalChecklist, updateChecklistItem, getBillTrends, getHomeTimeline, getPropertyValue } from './endpoints/homeProfile';
export { sendRequest, acceptRequest, rejectRequest, getConnections, getPendingRequests, blockUser, disconnect } from './endpoints/relationships';
export { createProfile as createProfessionalProfile, getMyProfile as getMyProfessionalProfile, discoverProfessionals, startVerification } from './endpoints/professional';
export {
  submitResidencyClaim,
  getHomeClaims,
  approveResidencyClaim,
  rejectResidencyClaim,
  getMyClaims,
  getHouseholdAccessRequests,
  approveHouseholdAccessRequest,
  rejectHouseholdAccessRequest,
} from './endpoints/homes';
export { getHub, getHubToday, getDiscovery, getHubPreferences, updateHubPreferences, dismissDensityMilestone } from './endpoints/hub';
export { getLocation, setLocation, resolveLocation, setPinned, setRadius } from './endpoints/location';
export { getListings, getNearbyListings, searchListings, createListing, getListing, toggleSave as toggleListingSave, getSavedListings, getMyListings, getUserListings, getCarouselListings, refreshListing, getListingsInBounds, browseListings, discoverListings, autocompleteListings } from './endpoints/listings';
export {
  submitOwnershipClaim,
  getMyOwnershipClaims,
  deleteMyOwnershipClaim,
  getHomeOwners,
  getSecuritySettings,
  getDisputeDetails,
  getHomeOwnershipClaims,
  getOwnershipClaimDetail,
  getOwnershipClaimComparison,
  reviewOwnershipClaim,
  uploadClaimEvidence,
  resolveOwnershipClaimRelationship,
  acceptOwnershipClaimMerge,
  challengeOwnershipClaim,
} from './endpoints/homeOwnership';
export type { RefusedClaim } from './endpoints/homeOwnership';
export { getLinkPreview } from './endpoints/linkPreview';
export type { LinkPreviewData } from './endpoints/linkPreview';

// Re-export commonly used types from endpoints for convenient importing
export type { Post, PostType, PostVisibility, PostFormat, FeedSurface, PostComment, PostCreator, PostingIdentity, MapMarker, MatchedBusiness, FeedResponseV2, CursorPagination, SafetyAlertKind, LocationPrecision, VisibilityScope, PostAs, PersonalPostAs, PersonaPostAudience, Audience, DistributionTarget, FeedScope, PrecheckResult, FeedPreferences, ActiveSportsEvent, ActiveSportsEventsResponse } from './endpoints/posts';
export type { ProfessionalCategory, ProfessionalProfile } from './endpoints/professional';
export type { GigBid, GigCluster, GigStack, BrowseSections, BrowseResponse } from '@pantopus/types';
export type { PriceBenchmark, RebookableGig, SavedTaskSearch } from './endpoints/gigs';

// Types from listings (marketplace redesign)
export type { Listing, ListingLayer, ListingType, ListingCategory, ListingCondition, ListingStatus, ListingCreator, MarketplaceBrowseParams, MarketplaceBrowseResponse, MarketplaceDiscoverResponse, MarketplaceAutocompleteResponse, ListingCategoryCluster, ListingOffer, ListingOfferStatus, CardConfirm, ReputationScore, PriceSuggestion, TransactionReview, SavedSearch, ItemSearchFilters, ShopWatch, ShopWatchList, ShopWatchWish } from './endpoints/listings';

// Types from businesses
export type { BusinessUser, BusinessProfile, BusinessLocation, BusinessDiscoverItem, MapBusinessMarker, BusinessInsights, DiscoverySearchResult, DiscoverySearchResponse, CatalogCategory, CatalogItem, OptionCounts, OptionCountsInput, CatalogPreviewItem, MatchedItem, NearbyShop, ItemSearchResult, DiscoverySort, EndorsementInfo, OnboardingChecklistItem, OnboardingStatus, VerificationEvidence, VerificationStatus, FoundingOfferStatus, FoundingSlotClaim, BusinessDashboardResponse, BusinessInvoice, InvoiceLineItem, InvoiceRecipient, BusinessPage, BusinessMembership, BusinessReview, BusinessHours, BusinessSpecialHours, MapBusinessesResponse, BusinessMapGroup, MapListing, MapListingCell, ListingOfficialLine, BusinessListing, SearchListing, ListingReportKind, BusinessMapSearchResponse, BusinessSuggestKind, BusinessSuggestion, BusinessSuggestResponse, PublicCatalogItem, PublicBusinessBooking, BusinessLiveMoment, MapLatestMoment, InsightsPeriod, InsightsTrend, InsightsCapabilities, InsightsViewSource, InsightsPage, InsightsCard, InsightsBlock, InsightsRow, InsightsTile, InsightsAction,
  InsightsActionTaps, InsightsFunnel, InsightsTopMoment, InsightsPresence, InsightsServices, InsightsCustomers, InsightsRevenue, InsightsActionQueue, LocalPotential, LocalPotentialRadius, LocalPotentialTier, BusinessPublicEvent, BusinessPublicEventSource, BusinessPageSource, InquirySource } from './endpoints/businesses';

// Types from homeOwnership
export type {
  DisputeInfo,
  HomeOwner,
  OwnershipClaim,
  OwnershipClaimDetail,
  OwnershipClaimComparison,
  OwnershipClaimSubmissionResponse,
  SecuritySettings,
  SecurityState,
  ClaimPhaseV2,
  ClaimRoutingClassification,
  HouseholdResolutionState,
  HouseholdRemovalVote,
  ClaimApprovalProgress,
  ClaimInfoRequest,
  ClaimReviewApproval,
  ClaimIdentityCheckState,
  ClaimProofState,
} from './endpoints/homeOwnership';

// Types from homes
export type {
  AddressCheckResult,
  AttomPropertyDetailPayload,
  CountyRecord,
  CountyRecordRow,
  CountyRecordSection,
  CountyPage,
  AddHomeCountyCheck,
  HouseholdCountyCheck,
  FloorPlanLayout,
  FloorPlanSuggestion,
  HomePropertyDetailResponse,
  DocumentFact,
  DocumentFactsAnswer,
  DocumentKind,
  HouseholdDocumentsOffer,
  HouseholdAnswer,
  HouseholdFact,
  HouseholdFactChange,
  HouseholdGroup,
  HouseholdPart,
  HouseholdQuestion,
  HouseholdAccessRequestRow,
  PropertySuggestionsResponse,
  PropertySuggestionTier,
} from './endpoints/homes';
export type { HomeBusinessLink } from './endpoints/homeProfile';

// Types from hub
export type { ActionItem, ActivityItem, DiscoveryItem, DiscoveryFilter, JumpBackInItem, HubHome, HubPersonalCard, HubHomeCard, HubBusinessCard, SetupStep, HubPayload, NeighborDensity } from './endpoints/hub';

// Types from businessIam
export type { BusinessAuditEntry } from './endpoints/businessIam';

// Types from homeIam
export type { AuditEntry, GuestPass, ScopedGrant, MemberClaimReview } from './endpoints/homeIam';

// Types from homeGuest
export type { GuestPassView, SharedResourceView, PasscodeRequired } from './endpoints/homeGuest';

// Types from mailboxV2
export type { MailItemV2, MailKind, MailCard, MailCardReply, CardFrontThumb, MailRemovedInfo, Drawer, Tab, PendingRouting, EarnOffer, EarnBalance, MailPackage, PackageEvent, SenderTrust, MailDaySummary as MailDaySummaryV2 } from './endpoints/mailboxV2';

// Types from mailboxV2Phase2
export type { BookletPage, BookletMail, CertifiedMail, AuditEvent, VaultFolder, VaultSearchResult } from './endpoints/mailboxV2Phase2';

// Types from mailboxV2Phase3
export type { TranslationResult, CommunityMailItem, CommunityType, HomeAssetSummary, HomeMapPin, MapPinType, MailMemoryItem, YearInMail, MailDaySummary, MailDaySettings, AssetDetection, Stamp, SeasonalTheme, StampRarity, MailTask, VacationHold, HoldAction, PackageHoldAction, EarnWallet, WalletTransaction, TopSender, MailAssetLink } from './endpoints/mailboxV2Phase3';

// Types from tenant
export type { TenantHomeStatus, TenantLease, TenantLeaseState, LandlordInfo } from './endpoints/tenant';

// Types from addressValidation
export type { AddressVerdictStatus, AddressVerdict, NormalizedAddress, ValidateAddressResponse, AddressCandidate, AddressClaim, MailVerificationStatus, MailVerifyStartResponse, MailVerifyConfirmResponse, MailVerifyStatusResponse } from './endpoints/addressValidation';
export { validateAddress, validateUnit, claimAddress, startMailVerification, confirmMailVerification, resendMailVerification, getMailVerificationStatus } from './endpoints/addressValidation';

// Convenience exports from businessSeats (Identity Firewall)
export { getMySeats, getBusinessSeats as getSeats, getSeatDetail, createSeatInvite, getInviteDetails, acceptInvite, declineInvite, updateSeat, removeSeat } from './endpoints/businessSeats';

// Convenience exports from privacy (Identity Firewall)
export { getPrivacySettings, updatePrivacySettings, getBlocks, createBlock, removeBlock } from './endpoints/privacy';
export { getMyLocalProfile, updateMyLocalProfile, getLocalProfile, getLocalProfileActivity, getLocalProfileGigs, getLocalProfileListings } from './endpoints/localProfiles';
export type { OwnLocalProfile, UpdateLocalProfilePayload } from './endpoints/localProfiles';
export { createPersona, getMyPersona, getMyAudienceIdentity, getPersonaCategoryPolicies, updatePersona, getPersona, getPersonaPosts, followPersona, unfollowPersona, getPersonaFollowStatus, updatePersonaFollowPreferences, getPersonaFollowers, updatePersonaFollower } from './endpoints/personas';
export type { AudienceIdentity, PersonaCategoryPolicy } from './endpoints/personas';
export { listOwnerTiers, listPublicTiers, updateTier, setTierVisibility, deleteTier } from './endpoints/personaTiers';
export type { OwnerTier, PublicTier, TierStatus, TierReplyPolicy, TierUpdatePayload } from './endpoints/personaTiers';
export { getBroadcastMessages, publishBroadcastMessage, markBroadcastMessageRead } from './endpoints/broadcast';
export { getIdentityCenter, getViewAsPreview, getHomeMirror, updateBridgeSettings } from './endpoints/identityCenter';
export { searchProfiles } from './endpoints/identitySearch';

// Convenience exports from magicTask
export { getMagicDraft, getBasicDraft, magicPost, undoTask, getTemplateLibrary, getSavedTemplates, saveTemplate, deleteSavedTemplate, useTemplate, getMagicSettings, updateMagicSettings } from './endpoints/magicTask';

// Convenience exports from AI Agent
export { streamChat, draftListing, draftListingFromImages, draftPost, summarizeMail, getPlaceBrief, getConversations as getAIConversations, deleteConversation as deleteAIConversation } from './endpoints/ai';

// Convenience exports from Mail Compose
export { sendComposedMail, searchRecipients, getRecipientHomeContext, requestAISuggestion, uploadVoicePostscript, getEscrowedMailPublic, openEscrowedCardGuest, claimEscrowedMail, withdrawEscrowedMail } from './endpoints/mailCompose';

// Types from Mail Compose
export type { SendMailResponse, RecipientSearchResult, HomeContext, EscrowedMailView, GuestOpenCardResponse, EscrowClaimErrorCode, ClaimEscrowedMailResponse, CardLinkFront } from './endpoints/mailCompose';

// Types from Magic Task
export type { MagicDraftRequest, MagicDraftResponse, MagicTaskDraft, MagicPostRequest, MagicPostResponse, SmartTemplate, SavedTaskTemplate, MagicSettings, ClarifyingQuestion, TaskItem, ScheduleType, PayType, TaskSourceFlow, PrivacyLevel, LocationMode } from '@pantopus/types';

// Types from AI Agent
export type { GigDraft, ListingDraft, PostDraft, ClarifyingQuestionAI, MailKeyFact, MailRecommendedAction, MailSummary, PlaceBriefHeadline, PlaceBriefSource, PlaceBrief, AIDraftType, AIChatDraft, AIChatMessage, AIConversation, AIStreamEvent, AIChatRequest, AIChatContext, AIDraftListingRequest, AIDraftListingResponse, AIDraftPostRequest, AIDraftPostResponse, AISummarizeMailRequest } from '@pantopus/types';

// Types from Home Intelligence
export type { DimensionScore, HomeHealthScore, SeasonalChecklistItem, SeasonalChecklist, BillTrendData, PropertyValueData, HomeTimelineItem } from '@pantopus/types';

// Types from identity (Identity Firewall)
export type { BusinessSeat, SeatListItem, SeatDetail, MySeat, InviteDetails, UserPrivacySettings, UpdatePrivacySettingsPayload, UserProfileBlock, CreateBlockPayload, CreateSeatInvitePayload, AcceptInvitePayload, DeclineInvitePayload, UpdateSeatPayload, NotificationWithContext, SeatInviteStatus, SeatBindingMethod, SearchVisibilityLevel, ProfileVisibilityLevel, BlockScopeType, NotificationContextType, NotificationFirewallContext, BusinessRoleBase, PublicIdentityType, PersonaCategory, PersonaAudienceLabel, PersonaAudienceMode, PersonaFollowStatus, PersonaRelationshipType, PublicAuthorIdentity, LocalProfile, AudienceProfile, BroadcastChannel, BroadcastMessage, IdentityCenterPayload } from '@pantopus/types';

// ============================================================
// Place — address-led home intelligence (W1.1)
// ============================================================
export * as place from './endpoints/place';                        // Place — PlaceIntelligence dashboard + T0 preview
export { getPlaceIntelligence, getPublicPlacePreview, getPublicPlaceReading } from './endpoints/place';
export type {
  PlacePreview,
  PlacePreviewStatus,
  PlacePreviewFlood,
  PlacePreviewDensity,
  PlacePreviewArea,
  PlacePreviewAha,
  PlacePreviewAhaTone,
  PlacePreviewLockedSection,
  PlacePreviewMoneyLead,
  PlacePreviewTone,
  PlacePreviewGlanceRow,
  PlacePreviewLayout,
  PlacePreviewMoney,
  PlaceReading,
} from './endpoints/place';

// Address calendar — what recurs at this address (wedge Phase 2, D6)
export * as addressCalendar from './endpoints/addressCalendar';
export { getAddressCalendar, setPickupDay, clearPickupDay } from './endpoints/addressCalendar';
export type { PickupWeekday, AddressCalendarResponse, SetPickupDayResponse, SetPickupDayRequest } from './endpoints/addressCalendar';

// Neighborhood — the density-gated door (four-tab IA, wedge Phase 1)
export * as neighborhood from './endpoints/neighborhood';
export { getNeighborhoodMeter, getNeighborhoodCells } from './endpoints/neighborhood';
export type {
  NeighborhoodMeter,
  NeighborhoodMeterState,
  NeighborhoodCell,
  NeighborhoodCellBucket,
  NeighborhoodCells,
} from './endpoints/neighborhood';

// Funnel — pre-account instrumentation beacons (wedge Phase 1)
export * as funnel from './endpoints/funnel';
export { recordFunnelEvent, recordCardWanted, rememberFunnelRoute, getFunnelRoute, getFunnelAnonId } from './endpoints/funnel';
export type { FunnelLayout } from './endpoints/funnel';
export type { ClientFunnelEventType } from './endpoints/funnel';

// Place — server-attested residency letters (Phase 1, #11)
export * as residencyLetters from './endpoints/residencyLetters';
export type {
  ResidencyLetter,
  ResidencyLetterStatus,
  ResidencyLetterAddress,
  ResidencyLetterVerification,
} from './endpoints/residencyLetters';

// Place — scoped live residency claims (Wave 1, Residency Pass)
export * as residencyClaims from './endpoints/residencyClaims';
export { RESIDENCY_CLAIM_EXPIRY_DAYS } from './endpoints/residencyClaims';
export type {
  ResidencyClaim,
  ResidencyClaimScope,
  ResidencyClaimStatus,
  ResidencyClaimLiveStatus,
  ResidencyClaimExpiryDays,
  ResidencyClaimView,
  ResidencyClaimVerification,
} from './endpoints/residencyClaims';

// Place — 911-ready household fridge cards (Wave 1, #2)
export * as fridgeCards from './endpoints/fridgeCards';
export type {
  FridgeCard,
  FridgeCardSectionKey,
  FridgeCardStatus,
  FridgeCardItem,
  FridgeCardSection,
  FridgeCardContent,
  FridgeCardPublic,
} from './endpoints/fridgeCards';

// Place — mailbox reality check (Wave 1, #3)
export * as mailboxCheck from './endpoints/mailboxCheck';
export type {
  MailboxCheck,
  MailboxCheckVerdict,
  MailboxFinding,
  MailboxFindingSeverity,
  MailboxPhysicalStatus,
} from './endpoints/mailboxCheck';

// Place — home record watch, rate-watch half (Wave 2b)
export * as recordWatch from './endpoints/recordWatch';
export * as homeRecord from './endpoints/homeRecord';                  // Home record page (/api/public/home-record, /api/homes/:id/record)
export * as profilePage from './endpoints/profilePage';                // Profile with sources (/api/profile-page, contract v1)
export type {
  ProfilePage, ProfilePageHeader, ProfilePageSummary, ProfilePageTab, ProfilePageAction, ProfileBlock, ProfileKnownBlock,
  ProfileLine, ProfileBadgeLine, ProfileInk, ProfileLane, ProfileView, ProfilePreviewView, ProfileLink, ProfileMore,
  ProfileRings, ProfilePlace, ProfileShare, ProfileSharePart, ProfileSharePartKey, ProfilePartSetting,
  ProfileLinesBlock, ProfileSaysBlock, ProfileKnownForBlock, ProfileKnownForLine, ProfileKnownForWrite, ProfileKnownForWriteBlock, ProfileKnownForHiddenBlock, ProfileLinesForYouBlock, ProfileKnownForRead, ProfileKnownForSheet, ProfileOpenDoorsBlock, ProfileLeaveCard, ProfileCardSheet, ProfileCard, ProfileCardsBlock, ProfileDoorSetting, ProfileInCommonBlock, ProfileDoorsBlock,
  ProfileDoor, ProfileShelfBlock, ProfileNoticeBlock, ProfilePromptsBlock, ProfilePinnedPostsBlock, ProfileRowsBlock, ProfileCanDoBlock,
  ProfileSkill, ProfilePiecesBlock, ProfilePiece, ProfileWorkRingsBlock, ProfileCircleBlock, ProfileCirclePerson,
  ProfileOwnsBlock, ProfileRecordChartBlock, ProfileMoreCloserBlock, ProfilePieceRead, ProfileMonthRead, ProfileLinkPiece, ProfileShareLink, ProfileMark,
  ProfileLinkCard, ProfileLinkSignIn, ProfileCredit, ProfileAttachment, ProfilePieceOffer, ProfilePieceFields, ProfileMyPieces,
  ProfileAsk, ProfileSuggestedCredit, ProfileRoleLine, ProfileRoleFields,
  ProfileCircleRead, ProfileCircleGroup, ProfileCover, ProfileCoverFrame, ProfileShelfObject, ProfileWallBlock, ProfileWallFrame,
  ProfileMet, ProfileHandshakeThem, ProfileDistance, ProfileAskBox, ProfileAskAnswer,
} from './endpoints/profilePage';
export type { RecordWatch, RecordWatchEvaluation } from './endpoints/recordWatch';

// Place — Block Founders growth mechanic (Wave 3)
export * as blockFounders from './endpoints/blockFounders';
export type { BlockStatus, BlockMeter, BlockInviteRecipient, BlockInviteResult } from './endpoints/blockFounders';

// Place — the Real Rent Benchmark, resident contribution half (Wave 3)
export * as realRent from './endpoints/realRent';
export type { RentReport } from './endpoints/realRent';

export * as identityCheck from './endpoints/identityCheck'; // Who somebody is, before Pantopus books or says yes by itself

// Faster home verification (FASTVERIFY): the verify sheet's choices and the fast checks, behind database flags.
export * as homeVerify from './endpoints/homeVerify';
export type {
  VerifyOptions, VerifyOption, VerifyOptionId, VerifyLevel, FastCheckKind, OwnerCheck, SaleQuestion, IdCheckState,
  OwnerNoticeState, OwnerObjectionReason,
} from './endpoints/homeVerify';

// Place — Unlisted: the address-removal surface (Wave 4)
export * as unlisted from './endpoints/unlisted';
export { UNLISTED_REMOVAL_STATUSES } from './endpoints/unlisted';
export type {
  UnlistedProfile,
  UnlistedHomeProfile,
  UnlistedStateProgram,
  UnlistedBroker,
  UnlistedBrokerGroup,
  UnlistedRemoval,
  UnlistedRemovalStatus,
  UnlistedRemovalMethod,
  PublicUnlisted,
} from './endpoints/unlisted';

// Place — Before-You-Sign Scout: an address you do NOT live at (Wave 5)
export * as scout from './endpoints/scout';
export type {
  ScoutStatus,
  ScoutResponse,
  ScoutReport,
  ScoutPlace,
  ScoutFlood,
  ScoutFloodCost,
  ScoutRadon,
  ScoutWater,
  ScoutRent,
  ScoutAsk,
  ScoutOptions,
} from './endpoints/scout';

// Place — verified-only neighbor messaging (W2.6)
export * as neighborMessages from './endpoints/neighborMessages';
export type {
  NeighborMessageTemplate,
  NeighborReplyTemplate,
  NeighborMessageTemplates,
  NeighborMessageSender,
  NeighborMessageReply,
  ReceivedNeighborMessage,
  SentNeighborMessage,
  SendNeighborMessageInput,
} from './endpoints/neighborMessages';

// Convenience type re-exports for the Calendarly scheduling contract (W0).
// Namespace access (api.scheduling.*, api.publicBooking.*) is the primary
// surface; these mirror the most-used types. (InvoiceLineItem is omitted to
// avoid colliding with the businesses re-export above — use the namespace.)
export type {
  SchedulingOwnerType,
  SchedulingOwnerRef,
  BookingPage,
  BookingPageInput,
  EventType,
  EventTypeDetail,
  EventTypeInput,
  IntakeQuestion,
  EventTypeAssignee,
  EventTypeAssignment,
  AvailabilitySchedule,
  AvailabilityRule,
  AvailabilityOverride,
  AvailabilityBlock,
  AvailabilityBundle,
  NotificationPreferences,
  Booking,
  BookingStatus,
  BookingSource,
  BookingDetail,
  BookingsSummary,
  BookingCreateInput,
  BookingSlot,
  SlotConflict,
  SlotConflictCode,
  OneOffLink,
  PublicBookingPage,
  PublicEventType,
  PublicSlotsResponse,
  PublicOneOff,
  PublicBookingInput,
  PublicBookingSummary,
  ManageBookingRow,
  CreatePublicBookingResult,
  BookingManageView,
  Workflow,
  WorkflowTrigger,
  MessageTemplate,
  MessageChannel,
  PaymentsStatus,
  Package,
  MyPackageCredit,
  Invoice,
  ConnectedCalendar,
  Resource,
  Visit,
  FindATime,
  WhosFree,
  TeamAvailability,
  Poll,
  PollDetail,
  WaitlistEntry,
  NoShowInsights,
  TeamInsights,
  HomeCalendarUnionEvent,
  DecodedSchedulingError,
} from '@pantopus/types';

// Durable task stop requests and their exact receipts.
export type { GigStopAction, GigStopFinancialAction, GigStopReason, GigStopTerms, GigStopPreview,
  GigStopRequest, GigStopReceipt, GigStopProgress, GigStopCommand } from './endpoints/gigStop';
export { assertHomeTaskSession, taskSessionChanged } from './taskSessionScope';
export type { HomeTaskSessionScope } from './taskSessionScope';
export { taskSessionHeaders } from './taskSessionScope';

export * as claimEvidence from './endpoints/claimEvidence';
export type { ClaimEvidenceSession } from './endpoints/claimEvidence';

export * as homeMemberRemovals from './endpoints/homeMemberRemovals';
export * as homeResidencyClaims from './endpoints/homeResidencyClaims';
export * as homeResidencyReviewHistory from './endpoints/homeResidencyReviewHistory';

export type { GigTipTerms, GigTipPreview, GigTipRequest, GigTipReceipt, GigTipCheckout, GigTipProgress, GigTipCommand } from './endpoints/payments';
