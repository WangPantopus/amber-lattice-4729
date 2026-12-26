@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.compose.listing

import app.pantopus.android.data.api.models.listings.ListingDto

/** A listing as the wizard's form has it, to edit it. */
internal object ListingComposeProjection {
    /**
     * Pure projection from a backend [ListingDto] to the
     * wizard's [ListingComposeFormState]. Public for unit tests
     * asserting prefill correctness.
     */
    fun project(
        listing: ListingDto,
        jumpToStep: ListingComposeStep? = null,
    ): ListingComposeFormState {
        val category = mapCategory(listing)
        val condition =
            listing.condition?.let { raw ->
                ListingComposeCondition.entries.firstOrNull { it.key == raw }
            }
        val priceKind =
            when {
                listing.isFree == true || category == ListingComposeCategory.Free ->
                    ListingComposePriceKind.Free
                listing.price != null -> ListingComposePriceKind.Fixed
                else -> null
            }
        val priceAmount =
            when {
                listing.isFree == true -> ""
                listing.price == null -> ""
                listing.price % 1.0 == 0.0 -> listing.price.toInt().toString()
                else -> "%.2f".format(listing.price)
            }
        val (locationKind, locationLabel) =
            if (!listing.locationName.isNullOrEmpty()) {
                ListingComposeLocationKind.MeetPoint to listing.locationName
            } else {
                ListingComposeLocationKind.SavedAddress to ""
            }
        val photos =
            (listing.mediaUrls ?: emptyList()).map { url ->
                ListingComposePhoto(token = url)
            }
        val landingStep = jumpToStep ?: ListingComposeStep.Review
        return ListingComposeFormState(
            step = landingStep.ordinal0,
            entryMode = ListingComposeEntryMode.Manual,
            photos = photos,
            title = listing.title.orEmpty(),
            category = category,
            condition = condition,
            bodyText = listing.description.orEmpty(),
            priceKind = priceKind,
            priceAmount = priceAmount,
            fulfillment = ListingComposeFulfillment.Pickup,
            locationKind = locationKind,
            locationLabel = locationLabel,
            showsArea = listing.showsArea == true,
            showedArea = listing.showsArea,
            // Preserve the real backend category so a PATCH
            // doesn't downgrade e.g. `furniture` to `other`.
            backendCategory = listing.category,
            ingredients = listing.ingredients.orEmpty().joinToString(", "),
            bestByDay = listing.bestByDate,
        )
    }

    private fun mapCategory(listing: ListingDto): ListingComposeCategory? =
        // listing_type is most precise — differentiates Wanted,
        // Free, and rentals from a plain Goods listing.
        when (listing.listingType) {
            "wanted_request" -> ListingComposeCategory.Wanted
            "free_item" -> ListingComposeCategory.Free
            "rent_sublet", "vehicle_rent" -> ListingComposeCategory.Rentals
            "vehicle_sale" -> ListingComposeCategory.Vehicles
            "sell_item" -> mapSellItemCategory(listing)
            else -> mapLayerCategory(listing)
        }

    private fun mapSellItemCategory(listing: ListingDto): ListingComposeCategory =
        if (listing.layer == "vehicles") {
            ListingComposeCategory.Vehicles
        } else {
            ListingComposeCategory.Goods
        }

    private fun mapLayerCategory(listing: ListingDto): ListingComposeCategory? =
        when (listing.layer) {
            "vehicles" -> ListingComposeCategory.Vehicles
            "rentals" -> ListingComposeCategory.Rentals
            "goods" ->
                if (listing.isFree == true) {
                    ListingComposeCategory.Free
                } else {
                    ListingComposeCategory.Goods
                }
            else -> null
        }
}
