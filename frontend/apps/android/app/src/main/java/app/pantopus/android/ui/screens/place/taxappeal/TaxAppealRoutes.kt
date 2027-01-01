package app.pantopus.android.ui.screens.place.taxappeal

import app.pantopus.android.data.api.models.place.TaxAppealAction

/** Where a card's button leads inside the app, for the home it names. */
class TaxAppealRoutes(
    val onAddHome: () -> Unit,
    val onConfirmOwner: (homeId: String) -> Unit,
    val onClaimStatus: (homeId: String) -> Unit,
    val onOpenMoney: (homeId: String) -> Unit,
    val onOpenRecord: (homeId: String) -> Unit,
) {
    internal fun follow(action: TaxAppealAction) {
        if (action.kind == "add_home") return onAddHome()
        val homeId = action.homeId ?: return
        when (action.kind) {
            "confirm_owner" -> onConfirmOwner(homeId)
            "claim_status" -> onClaimStatus(homeId)
            "open" -> if (action.screen == "money") onOpenMoney(homeId) else onOpenRecord(homeId)
        }
    }
}
