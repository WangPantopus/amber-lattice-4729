package app.pantopus.android.ui.screens.place.verify

/** What the card says after a recorded sale: the question, or "confirm once more" after "Yes, I live here". */
sealed interface SaleStep {
    data class Question(
        val saleDate: String,
    ) : SaleStep

    data object ConfirmAgain : SaleStep
}
