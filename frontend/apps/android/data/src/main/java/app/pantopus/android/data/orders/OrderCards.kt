package app.pantopus.android.data.orders

import app.pantopus.android.data.api.models.orders.BuyerOrderDto

/** The lock screen's card for a pickup order: every read of an order by its buyer comes by here. The app draws it (`OrderCardNotifier`). */
interface OrderCards {
    /** Where an order stands, as the server just said it. */
    fun follow(order: BuyerOrderDto)
}
