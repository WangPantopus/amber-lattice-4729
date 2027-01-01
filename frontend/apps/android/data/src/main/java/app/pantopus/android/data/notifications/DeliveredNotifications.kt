package app.pantopus.android.data.notifications

/** The notifications already on the phone. The app posts them, so it clears them too (`NotificationDispatcher`). */
interface DeliveredNotifications {
    fun clearDelivered()
}
