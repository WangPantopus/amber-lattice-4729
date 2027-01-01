package app.pantopus.android.di

import app.pantopus.android.core.notifications.OrderCardNotifier
import app.pantopus.android.data.auth.AccountDeviceCleanup
import app.pantopus.android.data.auth.AccountDeviceData
import app.pantopus.android.data.notifications.DeliveredNotifications
import app.pantopus.android.data.orders.OrderCards
import app.pantopus.android.push.NotificationDispatcher
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent

/** What the data layer (`:data`) asks of the app: it can't see the screens, the notifications or `MainActivity`. */
@Module
@InstallIn(SingletonComponent::class)
abstract class DataLayerModule {
    @Binds
    abstract fun accountDeviceCleanup(impl: AccountDeviceData): AccountDeviceCleanup

    @Binds
    abstract fun deliveredNotifications(impl: NotificationDispatcher): DeliveredNotifications

    @Binds
    abstract fun orderCards(impl: OrderCardNotifier): OrderCards
}
