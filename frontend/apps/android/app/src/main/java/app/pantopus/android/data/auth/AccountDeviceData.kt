package app.pantopus.android.data.auth

import android.content.Context
import androidx.datastore.preferences.core.edit
import app.pantopus.android.core.network.HomeDocumentTemporaryFiles
import app.pantopus.android.core.notifications.LiveCards
import app.pantopus.android.data.businessdiscovery.BusinessMapFeature
import app.pantopus.android.data.chats.ChatBadgeCoordinator
import app.pantopus.android.data.chats.ChatConversationPreferences
import app.pantopus.android.data.chats.ChatItemRepository
import app.pantopus.android.data.chats.ChatOutbox
import app.pantopus.android.data.deals.BidDraftStore
import app.pantopus.android.data.deals.HandoverCodeStore
import app.pantopus.android.data.gigs.GigCameraPhotos
import app.pantopus.android.data.gigs.GigDraftQueue
import app.pantopus.android.data.gigs.TaskInquiryStore
import app.pantopus.android.data.mailbox.HolidayCardsRepository
import app.pantopus.android.data.mailbox.MailEnclosureFiles
import app.pantopus.android.data.mailbox.MailboxRepository
import app.pantopus.android.data.moments.MomentsPosting
import app.pantopus.android.data.moments.MomentsRepository
import app.pantopus.android.data.orders.SentRefunds
import app.pantopus.android.data.orders.StorefrontBagStore
import app.pantopus.android.data.plans.PlansRepository
import app.pantopus.android.data.posts.PostCameraPhotos
import app.pantopus.android.data.pulse.ReinventedOwnNewStore
import app.pantopus.android.data.saved_places.TodayAreaStore
import app.pantopus.android.data.store.ScreenStore
import app.pantopus.android.data.widget.TodayWidgetStore
import app.pantopus.android.data.widget.WidgetSnapshotStore
import app.pantopus.android.ui.screens.audience_profile.broadcast_detail.BroadcastDetailSeedCache
import app.pantopus.android.ui.screens.audience_profile.compose_broadcast.BroadcastDraftStore
import app.pantopus.android.ui.screens.businesses.money.BusinessPaymentWanted
import app.pantopus.android.ui.screens.compose.pulse.PulseUnsentPostStore
import app.pantopus.android.ui.screens.crewday.crew.removeStatementFiles
import app.pantopus.android.ui.screens.feed.reinvented.ReinventedHomePromptOffers
import app.pantopus.android.ui.screens.feed.reinvented.ReinventedPulseSuggestViewModel
import app.pantopus.android.ui.screens.inbox.conversation.ChatMediaUrl
import app.pantopus.android.ui.screens.mailbox.cards.table.CardAnswerStore
import app.pantopus.android.ui.screens.moments.components.MomentSignalStore
import app.pantopus.android.ui.screens.place.detail.homeTodayPreferences
import app.pantopus.android.widget.PostcardWidgetStore
import coil.annotation.ExperimentalCoilApi
import coil.imageLoader
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import timber.log.Timber
import javax.inject.Inject
import javax.inject.Singleton

/**
 * What the device keeps for the signed-in account besides its tokens and the HTTP cache: the screens' store
 * (Instant Screens), Coil's image caches (chat and mail photos, avatars), the home-screen widgets' snapshots, the chat badge
 * snapshot, chat mute/hide choices, Support Train reservation patches, the broadcast seed, queued
 * offline task drafts and the Today cards' per-home dismissals. Sign-out clears all of it so the next
 * person on the device finds nothing of the last account, as iOS `clearLocalSession` does.
 */
@Suppress("LongParameterList") // This existing account cleanup owner keeps all account-scoped stores together.
@Singleton
class AccountDeviceData
    @Inject
    constructor(
        @ApplicationContext private val context: Context,
        private val todayWidget: TodayWidgetStore,
        private val tasksWidget: WidgetSnapshotStore,
        private val chatBadges: ChatBadgeCoordinator,
        private val chatPreferences: ChatConversationPreferences,
        private val broadcastSeeds: BroadcastDetailSeedCache,
        private val gigDrafts: GigDraftQueue,
        private val screenStore: ScreenStore,
        private val chatOutbox: ChatOutbox,
        private val chatItems: ChatItemRepository,
        private val plans: PlansRepository,
        private val moments: MomentsRepository,
        private val momentsPosting: MomentsPosting,
        private val momentSignals: MomentSignalStore,
        private val postcards: PostcardWidgetStore,
        private val liveCards: LiveCards,
        private val ownNew: ReinventedOwnNewStore,
    ) : AccountDeviceCleanup {
        /** Never throws: a part that fails is logged and the rest is still cleared. */
        @OptIn(ExperimentalCoilApi::class)
        override suspend fun clear() {
            // First, so a reply still in flight can't write the last account's data back (generation number).
            ReinventedHomePromptOffers.clearAccount()
            liveCards.clearAccount()
            ownNew.clearAccount()
            momentSignals.clearAccount()
            postcards.clearAccount()
            chatOutbox.clear()
            chatItems.clear()
            screenStore.wipe()
            plans.clearAccount()
            // The next person must not see the last account's rings, nor send its photos and videos as theirs.
            moments.clearAccount()
            MailboxRepository.forgetAccount()
            HolidayCardsRepository.forgetAccount()
            runCatching { HolidayCardsRepository.forgetCardPages(context) }
                .onFailure { Timber.w(it, "Sign-out could not empty the cards' pages") }
            // The city's Today read before an address (TABCARD §4); the area itself stays under the account's own id.
            TodayAreaStore.forgetAnswers()
            chatBadges.reset()
            broadcastSeeds.clear()
            BroadcastDraftStore.clearAll()
            CardAnswerStore.clearAll()
            BusinessPaymentWanted.clear()
            PulseUnsentPostStore.clear()
            gigDrafts.drafts.value.forEach { gigDrafts.remove(it.id) }
            withContext(Dispatchers.IO) {
                runCatching {
                    context.imageLoader.memoryCache?.clear()
                    context.imageLoader.diskCache?.clear()
                }.onFailure { Timber.w(it, "Sign-out could not clear the image caches") }
                runCatching {
                    todayWidget.clear()
                    tasksWidget.clear()
                }.onFailure { Timber.w(it, "Sign-out could not clear the widget snapshots") }
                runCatching { chatPreferences.clear() }
                    .onFailure { Timber.w(it, "Sign-out could not clear the chat preferences") }
                runCatching { context.homeTodayPreferences.edit { it.clear() } }
                    .onFailure { Timber.w(it, "Sign-out could not clear the Today preferences") }
                // And the files opened from its chats, with the photos taken for them.
                runCatching { ChatMediaUrl.removeLocalFiles(context.cacheDir) }
                    .onFailure { Timber.w(it, "Sign-out could not remove the chat files") }
                // And the photos taken with the camera for its task posts and its posts.
                runCatching { GigCameraPhotos.remove(context.cacheDir) }
                    .onFailure { Timber.w(it, "Sign-out could not remove the task camera photos") }
                runCatching { PostCameraPhotos.remove(context.cacheDir) }
                    .onFailure { Timber.w(it, "Sign-out could not remove the post camera photos") }
                // And the Moments it was still posting, with their photos and videos.
                runCatching { momentsPosting.clearAccount() }
                    .onFailure { Timber.w(it, "Sign-out could not remove the Moments being posted") }
                // And what it was about to order.
                runCatching { StorefrontBagStore.forgetAccounts(context) }
                    .onFailure { Timber.w(it, "Sign-out could not remove the bags") }
                runCatching { SentRefunds.forgetAccounts(context) }
                    .onFailure { Timber.w(it, "Sign-out could not remove the refunds being sent") }
                // And the bids it put aside.
                runCatching { BidDraftStore.forgetAccounts(context) }
                    .onFailure { Timber.w(it, "Sign-out could not remove the unsent bids") }
                runCatching { TaskInquiryStore.forgetAccounts(context) }
                    .onFailure { Timber.w(it, "Sign-out could not remove the unsent questions to businesses") }
                // And the codes for a door without a connection.
                HandoverCodeStore.forgetAccounts(context)
                // And what it searched for lately, in Pulse and on the business map.
                runCatching {
                    ReinventedPulseSuggestViewModel.forgetAccounts(context)
                    BusinessMapFeature.forgetRecents(context)
                }.onFailure { Timber.w(it, "Sign-out could not remove the recent searches") }
                // And the mail enclosures it opened.
                runCatching { MailEnclosureFiles.remove(context.cacheDir) }
                    .onFailure { Timber.w(it, "Sign-out could not remove the opened mail enclosures") }
                // And the money of its crew days, shared as a file.
                runCatching { removeStatementFiles(context.cacheDir) }
                    .onFailure { Timber.w(it, "Sign-out could not remove the crew days' statements") }
                // And its exported Home documents, emergency card and residency letters.
                runCatching { HomeDocumentTemporaryFiles.clearPreviousLaunch(context.cacheDir) }
                    .onFailure { Timber.w(it, "Sign-out could not remove the exported documents") }
            }
        }
    }
