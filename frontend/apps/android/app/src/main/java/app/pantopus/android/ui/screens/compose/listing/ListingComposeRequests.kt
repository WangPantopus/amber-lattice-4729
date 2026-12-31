@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.compose.listing

import app.pantopus.android.data.api.models.common.RawJson
import app.pantopus.android.data.api.models.listings.CreateListingRequest
import app.pantopus.android.data.api.models.listings.UpdateListingRequest
import app.pantopus.android.data.listings.PlacePoint
import app.pantopus.android.ui.screens.deals.items.ItemChange

/** What goes out when the form is sent. [asksItem]: its hours and facts are part of it (`deal_items`). */
internal fun ListingComposeFormState.createRequest(
    category: ListingComposeCategory,
    asksItem: Boolean,
    facts: RawJson?,
    handoff: RawJson?,
    /** Where it changes hands, for the search alone. The home's id never goes along: everybody could read it. */
    point: PlacePoint?,
) = CreateListingRequest(
    title = title.trim(),
    // The page after the camera has no field for it: without a suggestion from the photos there is none, and the server refuses an empty one.
    description = bodyText.trim().ifEmpty { null },
    price = submittedPrice,
    isFree = isFree,
    category = submittedCategory(category),
    condition = condition?.key,
    mediaUrls = hostedPhotos,
    layer = category.layer,
    listingType = category.listingType,
    latitude = point?.latitude,
    longitude = point?.longitude,
    locationName = meetName,
    locationPrecision = precisionOf(point),
    // Beside their own hours, nothing is said for them about where.
    meetupPreference = if (asksItem) "flexible" else fulfillment.meetupPreference,
    deliveryAvailable = brings(asksItem),
    isWanted = category.isWanted,
    budgetMax = budget,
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
    point: PlacePoint?,
) = UpdateListingRequest(
    // Both or neither: left out, a listing's trades stay as they were.
    openToTrades = openToTrades.takeIf { asksTrades },
    tradePreferences = tradeWish.trim().takeIf { asksTrades },
    title = title.trim(),
    description = bodyText.trim(),
    price = submittedPrice,
    isFree = isFree,
    category = submittedCategory(category),
    condition = condition?.key,
    mediaUrls = hostedPhotos,
    layer = category.layer,
    listingType = category.listingType,
    // Their home has no name on the listing: an empty one takes the older name away.
    locationName = if (placeChanged) meetName.orEmpty() else locationLabel.takeIf { it.isNotEmpty() },
    latitude = point?.latitude.said().takeIf { placeChanged },
    longitude = point?.longitude.said().takeIf { placeChanged },
    locationPrecision = changedPrecision(point),
    meetupPreference = if (asksItem) null else fulfillment.meetupPreference,
    deliveryAvailable = brings(asksItem),
    isWanted = category.isWanted,
    // Emptied, it is said as 0: a budget that is left out stays as it was.
    budgetMax = if (asksBudget) budget ?: 0.0 else null,
    ingredients = submittedIngredients,
    bestByDate = submittedBestByDate,
    item = change?.item,
    handoff = change?.handoff,
)

/** "Open to trades" is for something with a price or a say on one: not for what is wanted or given for free. */
internal val ListingComposeFormState.asksTrades: Boolean get() = !asksBudget && !isFree

/** The name of the meet point; what was typed before they chose their own address stays here. */
private val ListingComposeFormState.meetName: String?
    get() = locationLabel.trim().takeIf { it.isNotEmpty() && locationKind == ListingComposeLocationKind.MeetPoint }

private fun Double?.said() = RawJson(this?.toString() ?: "null")

private val ListingComposeFormState.submittedPrice: Double? get() = if (isFree || asksBudget) null else priceAmount.toDoubleOrNull()

/** Only hosted URLs belong in the body: local captures upload as multipart after the listing exists. */
private val ListingComposeFormState.hostedPhotos: List<String> get() = photos.filter { it.isRemote }.map { it.token }

private fun ListingComposeFormState.brings(asksItem: Boolean): Boolean =
    if (asksItem) item.delivery else deliveryEnabled || fulfillment == ListingComposeFulfillment.Delivery
