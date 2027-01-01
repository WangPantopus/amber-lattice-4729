@file:Suppress("PackageNaming")

package app.pantopus.android.push

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import app.pantopus.android.MainActivity
import app.pantopus.android.R
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.core.routing.HomeTaskNotificationRoute
import app.pantopus.android.data.auth.TokenStorage
import app.pantopus.android.data.chats.ActiveChatThread
import app.pantopus.android.data.notifications.DeliveredNotifications
import com.google.firebase.messaging.RemoteMessage
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.runBlocking
import timber.log.Timber
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.random.Random

/**
 * Routes incoming FCM payloads to the right notification channel and,
 * on tap, into the same deep-link router iOS uses.
 *
 * Mirrors iOS `AppDelegate.userNotificationCenter(_:didReceive:)` — the
 * payload's `link` (or `deepLink`) is baked into the PendingIntent so
 * MainActivity's existing `ACTION_VIEW` handler feeds it into
 * `DeepLinkRouter.handle(uri)` on tap. Same trigger point, same
 * destination, both platforms.
 *
 * Android additionally splits the four payload families the backend
 * emits (chat / mail / gig bid / system) onto separate notification
 * channels so users can mute one without losing the others. The category
 * is inferred from the backend `type` field — the canonical list lives
 * in `backend/services/pushService.js`.
 */
@Singleton
class NotificationDispatcher
    @Inject
    constructor(
        @ApplicationContext private val appContext: Context,
        private val activeChatThread: ActiveChatThread,
        private val tokens: TokenStorage,
    ) : DeliveredNotifications {
        /** Channels match the four top-level families the backend emits. */
        enum class Channel(
            val id: String,
            val nameRes: Int,
            val importance: Int,
        ) {
            CHAT(
                id = "pantopus.chat",
                nameRes = R.string.notif_channel_chat,
                importance = NotificationManager.IMPORTANCE_HIGH,
            ),
            MAIL(
                id = "pantopus.mail",
                nameRes = R.string.notif_channel_mail,
                importance = NotificationManager.IMPORTANCE_DEFAULT,
            ),
            GIG_BID(
                id = "pantopus.gig_bid",
                nameRes = R.string.notif_channel_gig_bid,
                importance = NotificationManager.IMPORTANCE_HIGH,
            ),
            SYSTEM(
                id = "pantopus.system",
                nameRes = R.string.notif_channel_system,
                importance = NotificationManager.IMPORTANCE_DEFAULT,
            ),

            /** Nearby Plans: requests, yes and no, reminders, changes, cancellations. */
            PLANS(
                id = "pantopus.plans",
                nameRes = R.string.notif_channel_plans,
                importance = NotificationManager.IMPORTANCE_HIGH,
            ),

            /** Pickup orders (Wave D): a new one for the counter, and where the buyer's own stands. */
            ORDERS(
                id = "pantopus.orders",
                nameRes = R.string.notif_channel_orders,
                importance = NotificationManager.IMPORTANCE_HIGH,
            ),
        }

        /**
         * Resolved routing for a single FCM message. Exposed as a value so
         * the dispatching logic is unit-testable without RemoteMessage
         * (which can't be instantiated on the JVM).
         */
        data class Routing(
            val channel: Channel,
            val title: String?,
            val body: String?,
            val deepLink: String?,
            val category: String? = null,
            val homeId: String? = null,
            val taskId: String? = null,
            val date: String? = null,
            val recipientUserId: String? = null,
            val pushType: String? = null,
            val planId: String? = null,
            val requestId: String? = null,
            /** Plans for the holidays: the guest's invitation a "Let in" or "Not this time" acts on. */
            val inviteId: String? = null,
            val chatNotificationKey: String? = null,
            /** A brief's or nudge's notification id (its "Fewer like this", and the note a failed button leaves). */
            val nudgeId: String? = null,
            val conversationId: String? = null,
            /** The one card action a Mark done or Mark solved button sends (AI assistant phase 3 contract §9.2). */
            val assistantAction: String? = null,
        )

        /**
         * Hand off a [RemoteMessage] for foreground/background display.
         * Extracts the payload and posts a system notification on the
         * right channel. The deep link is baked into the notification's
         * PendingIntent so it only fires on tap — same trigger point
         * iOS uses in `userNotificationCenter(_:didReceive:)`.
         */
        fun dispatch(message: RemoteMessage) {
            val routing = withWhosComing(route(message.data, message.notification?.title, message.notification?.body), message.data)
            // Launch cut (2026-09-27): no system notification for a feature
            // hidden for the first launch (bids, listings, Beacon, bookings…).
            if (!DeepLinkRouter.isLaunchAvailable(message.data["type"], routing.deepLink)) {
                Timber.d("Push suppressed — its feature is hidden for the first launch")
                return
            }
            // The backend's chat push (`backend/routes/chats.js:1834`) is
            // data-only with `{ type: "chat_message", room_id, link }`, so
            // this fires in the foreground too — skip the system post when
            // the user is already looking at that very conversation.
            if (routing.channel == Channel.CHAT && activeChatThread.isViewing(message.data["room_id"])) {
                Timber.d("Chat push suppressed — conversation is on screen")
                return
            }
            postNotification(routing)
        }

        /**
         * Pure routing — takes a flat `data` map (as FCM delivers it) plus
         * the optional title/body from the notification block, and returns
         * the resolved [Routing]. Stays JVM-only so tests don't need
         * Robolectric.
         */
        internal fun route(
            data: Map<String, String>,
            notificationTitle: String? = null,
            notificationBody: String? = null,
        ): Routing {
            val channel = channelFor(data["type"])
            val title = notificationTitle ?: data["title"]
            val body = notificationBody ?: data["body"]
            var deepLink =
                HomeTaskNotificationRoute.pushPath(data)
                    // A brief or nudge opens the assistant at its message, in the conversation it was added to.
                    ?: DeepLinkRouter.assistantNotificationPath(data["type"], data["notificationId"], data["link"], data["conversation_id"])
                    ?: DeepLinkRouter.heldItemPath(data["type"], data["link"], data)
                    ?: DeepLinkRouter.notificationPath(data["type"], data["link"])
                    ?: data["deepLink"]
                    ?: briefingOrReceiptLink(data)
            // Chat pushes link to `/chat/<roomId>` with the sender name in
            // the title — forward it as a `name` query param so the
            // conversation header has a display name on cold-open
            // (`DeepLinkRouter.Destination.Conversation.name`).
            if (channel == Channel.CHAT && deepLink != null && !title.isNullOrBlank() && !deepLink.contains('?')) {
                deepLink = "$deepLink?name=${java.net.URLEncoder.encode(title, "UTF-8")}"
            }
            return Routing(
                channel = channel, title = title, body = body, deepLink = deepLink,
                category = data["category"],
                homeId = HomeTaskNotificationRoute.canonicalId(data["homeId"] ?: data["home_id"]),
                taskId = HomeTaskNotificationRoute.canonicalId(data["taskId"] ?: data["task_id"]),
                date = data["pickupDate"] ?: data["date"], recipientUserId = data["recipient_user_id"], pushType = data["type"],
                planId = data["plan_id"], requestId = data["request_id"], inviteId = data["invite_id"],
                chatNotificationKey = if (channel == Channel.CHAT) data["notificationId"] ?: data["message_id"] else null,
                nudgeId = data["notificationId"].takeIf { DeepLinkRouter.assistantNotificationPath(data["type"], null, null) != null },
                conversationId = data["conversation_id"],
                assistantAction = data["assistant_action"],
            )
        }

        /**
         * Plans for the holidays: a guest's two notices ("Dana Lee is in", "Dana Lee wants to come") open the host's Who's
         * coming (`opens: whos_coming`) instead of the plan.
         */
        internal fun withWhosComing(
            routing: Routing,
            data: Map<String, String>,
        ): Routing {
            val planId = data["plan_id"]?.takeIf(String::isNotBlank) ?: return routing
            return when (data["opens"]) {
                "whos_coming" -> routing.copy(deepLink = "/plans/$planId/guests")
                // Business track B5: a check's notice ("Your check from …", "… refunded $12.00") opens the check (C1).
                "check" -> routing.copy(deepLink = "/plans/$planId/check")
                else -> routing
            }
        }

        /**
         * Morning/Evening Briefing and Monthly Receipt pushes ship no `link` —
         * the briefing carries `{ type, route: "/hub/today", briefingKind,
         * briefingDeliveryId }` (`backend/routes/internalBriefing.js:239`), and
         * the receipt push is typed only. Compose the same paths RN's
         * `resolveNotificationRoute` produces
         * (`pantopus/frontend/apps/mobile/src/utils/notificationRouting.ts:18`)
         * so the tap resolves the specific stored briefing / expands the card.
         */
        internal fun briefingOrReceiptLink(data: Map<String, String>): String? {
            val type = data["type"].orEmpty().lowercase()
            if (type == "monthly_receipt") return "/profile?tab=receipt"
            if (type !in briefingTypes) return null
            val kind =
                if (type == "evening_briefing") {
                    "evening"
                } else {
                    (data["briefingKind"] ?: data["briefing_kind"]).orEmpty().lowercase()
                }
            val deliveryId = data["briefingDeliveryId"] ?: data["briefing_delivery_id"]
            val resolvedKind = if (kind == "evening") "evening" else "morning"
            val suffix =
                if (deliveryId.isNullOrBlank()) {
                    ""
                } else {
                    "&deliveryId=${java.net.URLEncoder.encode(deliveryId, "UTF-8")}"
                }
            return "/hub-today?kind=$resolvedKind$suffix"
        }

        private val briefingTypes =
            setOf("daily_briefing", "morning_briefing", "evening_briefing")

        /**
         * Map a backend notification `type` to one of the app's channels.
         * The substring/prefix shapes catch the families enumerated in
         * `backend/services/pushService.js` (e.g. `bid_received`,
         * `gig_started`, `mail_delivered`, `chat_message`).
         */
        @Suppress("CyclomaticComplexMethod")
        internal fun channelFor(type: String?): Channel {
            val key = type?.lowercase() ?: return Channel.SYSTEM
            return when {
                key.startsWith("plan_") -> Channel.PLANS

                key.startsWith("business_order_") || key.startsWith("order_") -> Channel.ORDERS

                key == "chat" ||
                    key.startsWith("chat_") ||
                    key == "new_message" ||
                    key.endsWith("_message") ||
                    key.contains("message_") -> Channel.CHAT

                key == "mail" ||
                    key.startsWith("mail_") ||
                    key.startsWith("mailbox_") ||
                    key == "mailbox" -> Channel.MAIL

                key.startsWith("bid_") ||
                    key == "first_bid_received" ||
                    key.startsWith("gig_") ||
                    key == "gig_offer" -> Channel.GIG_BID

                else -> Channel.SYSTEM
            }
        }

        /**
         * Drops everything this app has in the shade. Called on sign-out, so the
         * next person on the device never reads the last account's notifications.
         */
        @Synchronized
        override fun clearDelivered() {
            runCatching { NotificationManagerCompat.from(appContext).cancelAll() }
                .onFailure { Timber.w(it, "Failed to clear delivered notifications") }
        }

        @Synchronized
        private fun postNotification(routing: Routing) {
            // Logout clears tokens before clearing notifications under this same lock.
            if (!recipientAllowed(routing)) return
            ensureChannel(routing.channel)
            val stableTag = routing.chatNotificationKey?.takeIf { it.isNotBlank() }?.let { "chat:$it" }
            val notificationId = if (stableTag == null) Random.nextInt() else 0
            val contentIntent = buildContentIntent(routing)
            val notification =
                NotificationCompat
                    .Builder(appContext, routing.channel.id)
                    .setSmallIcon(R.drawable.ic_notification)
                    .setContentTitle(routing.title ?: appContext.getString(R.string.app_name))
                    .apply { routing.body?.let(::setContentText) }
                    // A long message or notice reads in full when the notification is expanded.
                    .apply { routing.body?.takeIf { it.isNotBlank() }?.let { setStyle(NotificationCompat.BigTextStyle().bigText(it)) } }
                    // The content shows wherever the phone shows notification content, as for other apps; a locked
                    // phone set to hide sensitive content shows the public version instead (app name, kind of notice).
                    .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                    .setPublicVersion(publicVersion(routing.channel))
                    .setAutoCancel(true)
                    .setOnlyAlertOnce(stableTag != null)
                    .setContentIntent(contentIntent)
                    .setPriority(routing.channel.toCompatPriority())
                    .apply { addReminderActions(this, routing, notificationId) }
                    .apply { addPlanActions(this, routing, notificationId) }
                    .apply { addAssistantActions(this, routing, notificationId) }
                    .build()

            val nm = NotificationManagerCompat.from(appContext)
            // POST_NOTIFICATIONS is requested at runtime in MainActivity.
            // If it's still denied, drop silently — `nm.notify` would
            // throw SecurityException on Android 13+.
            if (
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(appContext, Manifest.permission.POST_NOTIFICATIONS) !=
                PackageManager.PERMISSION_GRANTED
            ) {
                Timber.d("POST_NOTIFICATIONS denied — skipping system post")
                return
            }
            if (!nm.areNotificationsEnabled()) {
                Timber.d("Notifications disabled — skipping system post")
                return
            }
            runCatching {
                if (stableTag == null) nm.notify(notificationId, notification) else nm.notify(stableTag, notificationId, notification)
            }.onFailure { Timber.w(it, "Failed to post FCM notification") }
        }

        /** The lock-screen stand-in for a notification whose content the phone hides: no sender, title or text. */
        private fun publicVersion(channel: Channel) =
            NotificationCompat
                .Builder(appContext, channel.id)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(appContext.getString(R.string.app_name))
                .setContentText(
                    appContext.getString(if (channel == Channel.CHAT) R.string.notif_public_chat else R.string.notif_public_other),
                ).build()

        /**
         * A push naming an account shows only while that account is signed in here: one can arrive after a sign-out
         * or an account change, when it was already on its way or the phone was offline at sign-out. A push naming
         * no account shows whoever is signed in (security notices), except chat, which always names one.
         */
        private fun recipientAllowed(routing: Routing): Boolean {
            val recipient = routing.recipientUserId?.takeIf { it.isNotBlank() } ?: return routing.channel != Channel.CHAT
            return runCatching { runBlocking { tokens.userId() }.equals(recipient, ignoreCase = true) }.getOrDefault(false)
        }

        private fun ensureChannel(channel: Channel) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val manager = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (manager.getNotificationChannel(channel.id) != null) return
            val nc = NotificationChannel(channel.id, appContext.getString(channel.nameRes), channel.importance)
            manager.createNotificationChannel(nc)
        }

        private fun addReminderActions(
            builder: NotificationCompat.Builder,
            routing: Routing,
            notificationId: Int,
        ) {
            if (routing.category !in setOf("PICKUP_REMINDER", "TASK_REMINDER", "TASK_REMINDER_DONE_ONLY")) return
            val identity = runCatching { runBlocking { tokens.sessionIdentity() } }.getOrNull() ?: return
            if (identity.first != routing.recipientUserId) return
            val session = ReminderActionReceiver.sessionFingerprint(identity) ?: return

            fun background(action: String): PendingIntent {
                val intent =
                    Intent(appContext, ReminderActionReceiver::class.java).apply {
                        this.action = action
                        data = Uri.parse("pantopus-reminder-action://$notificationId/$action")
                        putExtra(ReminderActionReceiver.RECIPIENT, routing.recipientUserId)
                        putExtra(ReminderActionReceiver.SESSION, session)
                        putExtra(ReminderActionReceiver.HOME, routing.homeId)
                        putExtra(ReminderActionReceiver.TASK, routing.taskId)
                        putExtra(ReminderActionReceiver.DATE, routing.date)
                        putExtra(ReminderActionReceiver.NOTIFICATION_ID, notificationId)
                    }
                return PendingIntent.getBroadcast(
                    appContext,
                    notificationId,
                    intent,
                    PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE,
                )
            }
            if (routing.category == "PICKUP_REMINDER") {
                if (routing.date?.matches(Regex("^\\d{4}-\\d{2}-\\d{2}$")) == true) {
                    builder.addAction(NotificationCompat.Action.Builder(0, "Bins out", background(ReminderActionReceiver.BINS_OUT)).build())
                }
            } else {
                addTaskReminderActions(builder, routing, session, ::background)
            }
        }

        /**
         * Nearby Plans' buttons (board A3): Accept and Decline on a request, On my way and Can't make it on a
         * reminder, Still coming and Can't make it on a change. They run in the background for the person the push
         * names, on this session only; the ones that share an address or leave a plan need the phone unlocked.
         */
        private fun addPlanActions(
            builder: NotificationCompat.Builder,
            routing: Routing,
            notificationId: Int,
        ) {
            val buttons = PlanActionReceiver.buttonsFor(routing.category) ?: return
            val planId = routing.planId ?: return
            val session = planActionSession(routing) ?: return
            buttons.forEachIndexed { index, button ->
                val intent =
                    Intent(appContext, PlanActionReceiver::class.java).apply {
                        action = button.action
                        data = Uri.parse("pantopus-plan-action://$notificationId/${button.action}")
                        putExtra(PlanActionReceiver.PLAN, planId)
                        putExtra(PlanActionReceiver.REQUEST, routing.requestId)
                        putExtra(PlanActionReceiver.INVITE, routing.inviteId)
                        putExtra(PlanActionReceiver.RECIPIENT, routing.recipientUserId)
                        putExtra(PlanActionReceiver.SESSION, session)
                        putExtra(PlanActionReceiver.NOTIFICATION_ID, notificationId)
                        putExtra(PlanActionReceiver.TITLE, routing.title)
                    }
                val pending =
                    PendingIntent.getBroadcast(
                        appContext,
                        notificationId * PLAN_ACTION_SLOTS + index,
                        intent,
                        PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE,
                    )
                builder.addAction(
                    NotificationCompat.Action
                        .Builder(0, button.label, pending)
                        .setAuthenticationRequired(button.needsUnlock)
                        .build(),
                )
            }
        }

        /**
         * The assistant's buttons (AI assistant phase 3 contract §9): Mark done or Mark solved when the push carries
         * the one card action they send and it passes both allowlists, and Fewer like this on every suggestion. They
         * run in the background for the person the push names, on this session only; Mark done and Mark solved need
         * the phone unlocked, as the task reminder's Done does. A button whose part is missing is left out.
         */
        private fun addAssistantActions(
            builder: NotificationCompat.Builder,
            routing: Routing,
            notificationId: Int,
        ) {
            val buttons = AssistantActionReceiver.buttonsFor(routing.category) ?: return
            val identity = runCatching { runBlocking { tokens.sessionIdentity() } }.getOrNull()
            if (identity?.first != routing.recipientUserId) return
            val session = ReminderActionReceiver.sessionFingerprint(identity) ?: return
            val action = AssistantActionReceiver.ButtonAction.parse(routing.assistantAction)
            buttons
                .filter { button ->
                    when (button.action) {
                        AssistantActionReceiver.FEWER -> routing.nudgeId != null
                        else -> action?.fits(button.action) == true
                    }
                }.forEachIndexed { index, button ->
                    val intent =
                        Intent(appContext, AssistantActionReceiver::class.java).apply {
                            this.action = button.action
                            data = Uri.parse("pantopus-assistant-action://$notificationId/${button.action}")
                            putExtra(AssistantActionReceiver.RECIPIENT, routing.recipientUserId)
                            putExtra(AssistantActionReceiver.SESSION, session)
                            putExtra(AssistantActionReceiver.NOTIFICATION_ID, notificationId)
                            putExtra(AssistantActionReceiver.NUDGE, routing.nudgeId)
                            putExtra(AssistantActionReceiver.CONVERSATION, routing.conversationId)
                            putExtra(AssistantActionReceiver.ASSISTANT_ACTION, routing.assistantAction)
                        }
                    val pending =
                        PendingIntent.getBroadcast(
                            appContext,
                            notificationId * PLAN_ACTION_SLOTS + index,
                            intent,
                            PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE,
                        )
                    builder.addAction(
                        NotificationCompat.Action
                            .Builder(0, button.label, pending)
                            .setAuthenticationRequired(button.needsUnlock)
                            .build(),
                    )
                }
        }

        /**
         * The session the Plans buttons are bound to, or null when the push isn't for the signed-in person on this
         * session (or a request push lacks its request id): then the notification shows without buttons.
         */
        private fun planActionSession(routing: Routing): String? {
            if (routing.category == PlanActionReceiver.CATEGORY_REQUEST && routing.requestId == null) return null
            if (routing.category == PlanActionReceiver.CATEGORY_GUEST_OK && routing.inviteId == null) return null
            val identity = runCatching { runBlocking { tokens.sessionIdentity() } }.getOrNull()
            return ReminderActionReceiver.sessionFingerprint(identity)?.takeIf { identity?.first == routing.recipientUserId }
        }

        private fun addTaskReminderActions(
            builder: NotificationCompat.Builder,
            routing: Routing,
            session: String,
            background: (String) -> PendingIntent,
        ) {
            val home = routing.homeId ?: return
            val task = routing.taskId ?: return
            if (routing.pushType != "task_due") return
            builder.addAction(
                NotificationCompat.Action.Builder(0, "Done", background(ReminderActionReceiver.TASK_DONE))
                    .setAuthenticationRequired(true).build(),
            )
            if (routing.category == "TASK_REMINDER") {
                val editRouting = routing.copy(deepLink = "/app/homes/$home/tasks/$task?edit=due_date")
                builder.addAction(NotificationCompat.Action.Builder(0, "Not now", buildContentIntent(editRouting, session)).build())
            }
        }

        private fun buildContentIntent(
            routing: Routing,
            reminderSession: String? = null,
        ): PendingIntent {
            val deepLink = routing.deepLink
            // The not-exported alias marks the open as this notification's (MainActivity.NOTIFICATION_OPEN).
            val intent =
                Intent().setClassName(appContext, MainActivity.NOTIFICATION_OPEN).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                    putExtra(ReminderActionReceiver.PUSH_OPEN, true)
                    putExtra(ReminderActionReceiver.PUSH_TYPE, routing.pushType)
                    if (reminderSession != null) {
                        putExtra(ReminderActionReceiver.ACTION, ReminderActionReceiver.TASK_NOT_NOW)
                        putExtra(ReminderActionReceiver.SESSION, reminderSession)
                        putExtra(ReminderActionReceiver.RECIPIENT, routing.recipientUserId)
                    }
                    if (!deepLink.isNullOrBlank()) {
                        action = Intent.ACTION_VIEW
                        data = normalizeForIntent(deepLink)
                    }
                    // Account-scoped pushes never navigate another signed-in person into this conversation (or to a
                    // connection's Moment, which only its recipient may see).
                    if (routing.channel == Channel.CHAT ||
                        DeepLinkRouter.assistantNotificationPath(routing.pushType, null, null) != null ||
                        routing.pushType == DeepLinkRouter.MOMENT_NEW_TYPE
                    ) {
                        routing.recipientUserId?.let { putExtra(ASSISTANT_RECIPIENT, it) }
                    }
                }
            val update = if (reminderSession == null) PendingIntent.FLAG_UPDATE_CURRENT else PendingIntent.FLAG_ONE_SHOT
            val flags = update or PendingIntent.FLAG_IMMUTABLE
            val requestCode = routing.chatNotificationKey?.hashCode() ?: Random.nextInt()
            return PendingIntent.getActivity(appContext, requestCode, intent, flags)
        }

        /**
         * Notification payloads carry path-style deep links (e.g.
         * `/gig/g_42`); MainActivity's deep-link forwarder only acts on
         * `Intent.ACTION_VIEW` with a non-null `Uri`, so wrap the path
         * in the `pantopus://` custom scheme. Full URLs pass through.
         */
        private fun normalizeForIntent(deepLink: String): Uri {
            val normalized =
                when {
                    deepLink.startsWith("pantopus://") || deepLink.startsWith("http") -> deepLink
                    deepLink.startsWith("/") -> "pantopus://" + deepLink.drop(1)
                    else -> "pantopus://$deepLink"
                }
            return Uri.parse(normalized)
        }

        private fun Channel.toCompatPriority(): Int =
            when (importance) {
                NotificationManager.IMPORTANCE_HIGH -> NotificationCompat.PRIORITY_HIGH
                NotificationManager.IMPORTANCE_LOW -> NotificationCompat.PRIORITY_LOW
                NotificationManager.IMPORTANCE_MIN -> NotificationCompat.PRIORITY_MIN
                else -> NotificationCompat.PRIORITY_DEFAULT
            }
    }

/** Request codes per notification: room for every Plans button on one notification. */
private const val PLAN_ACTION_SLOTS = 4

/** The recipient of an account-scoped push; retain the original extra key for pending intents created by older builds. */
const val ASSISTANT_RECIPIENT = "pantopus.assistant.recipient"
