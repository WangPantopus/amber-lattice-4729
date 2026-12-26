@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.compose.listing

import app.pantopus.android.data.api.models.common.RawJson
import app.pantopus.android.data.api.models.listings.CreateListingRequest
import app.pantopus.android.data.api.models.listings.UpdateListingRequest
import app.pantopus.android.ui.screens.deals.items.ItemChange

/** What goes out when the form is sent. [asksItem]: its hours and facts are part of it (`deal_items`). */
internal fun ListingComposeFormState.createRequest(
    category: ListingComposeCategory,
    asksItem: Boolean,
    facts: RawJson?,
    handoff: RawJson?,
) = CreateListingRequest(
    title = title.trim(),
    description = bodyText.trim(),
    price = submittedPrice,
    isFree = isFree,
    category = submittedCategory(category),
    condition = condition?.key,
    mediaUrls = hostedPhotos,
    layer = category.layer,
    listingType = category.listingType,
    locationName = locationLabel.takeIf { it.isNotEmpty() },
    // Beside their own hours, nothing is said for them about where.
    meetupPreference = if (asksItem) "flexible" else fulfillment.meetupPreference,
    deliveryAvailable = brings(asksItem),
    isWanted = category.isWanted,
    ingredients = submittedIngredients,
    bestByDate = submittedBestByDate,
    item = facts,
    handoff = handoff,
)

internal fun ListingComposeFormState.updateRequest(
    category: ListingComposeCategory,
    asksItem: Boolean,
    /** Only together with another category; otherwise it is saved already. */
    change: ItemChange?,
) = UpdateListingRequest(
    title = title.trim(),
    description = bodyText.trim(),
    price = submittedPrice,
    isFree = isFree,
    category = submittedCategory(category),
    condition = condition?.key,
    mediaUrls = hostedPhotos,
    layer = category.layer,
    listingType = category.listingType,
    locationName = locationLabel.takeIf { it.isNotEmpty() },
    meetupPreference = if (asksItem) null else fulfillment.meetupPreference,
    deliveryAvailable = brings(asksItem),
    isWanted = category.isWanted,
    ingredients = submittedIngredients,
    bestByDate = submittedBestByDate,
    item = change?.item,
    handoff = change?.handoff,
)

private val ListingComposeFormState.submittedPrice: Double? get() = if (isFree) null else priceAmount.toDoubleOrNull()

/** Only hosted URLs belong in the body: local captures upload as multipart after the listing exists. */
private val ListingComposeFormState.hostedPhotos: List<String> get() = photos.filter { it.isRemote }.map { it.token }

private fun ListingComposeFormState.brings(asksItem: Boolean): Boolean =
    if (asksItem) item.delivery else deliveryEnabled || fulfillment == ListingComposeFulfillment.Delivery
