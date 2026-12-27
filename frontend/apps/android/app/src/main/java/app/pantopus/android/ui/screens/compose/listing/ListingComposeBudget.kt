@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.compose.listing

import androidx.compose.runtime.Composable
import androidx.compose.ui.text.input.KeyboardType
import app.pantopus.android.ui.components.PantopusFieldState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.screens.shared.wizard.blocks.HeadlineBlock
import app.pantopus.android.ui.screens.shared.wizard.blocks.SubcopyBlock

/*
 * Something wanted has no price: the form asks what they would pay at most, and nobody has to say it. The amount is kept in the
 * same place as a price (`priceAmount`), and sent as `budgetMax`.
 */

internal const val MAX_BUDGET = "Max budget"
internal const val MAX_BUDGET_FIELD = "Max budget (optional)"

internal val ListingComposeFormState.asksBudget: Boolean get() = category?.isWanted == true

/** What they typed, once it is a number. Null where nothing is said, or nothing to pay. */
internal val ListingComposeFormState.budget: Double?
    get() = priceAmount.toDoubleOrNull()?.takeIf { asksBudget && it > 0 }

/** Empty or 0 is right: then there is no budget. */
internal val ListingComposeFormState.isBudgetRight: Boolean
    get() = priceAmount.isEmpty() || priceAmount.toDoubleOrNull() != null

internal fun ListingComposeFormState.budgetSummary(): String = if (budget == null) "None" else "$$priceAmount"

/** In place of "Pricing & fulfillment", with its choice of prices. */
@Composable
internal fun BudgetPart(
    form: ListingComposeFormState,
    onAmount: (String) -> Unit,
) {
    HeadlineBlock("Budget & fulfillment")
    SubcopyBlock("Say the most you’d pay, if you like, and how you’d like to get it.")
    PantopusTextField(
        label = MAX_BUDGET_FIELD,
        value = form.priceAmount,
        onValueChange = onAmount,
        placeholder = "0.00",
        state = if (form.isBudgetRight) PantopusFieldState.Default else PantopusFieldState.Error("Enter an amount, or leave it empty."),
        keyboardType = KeyboardType.Decimal,
        fieldTestTag = "listingCompose_budgetMax",
    )
}
