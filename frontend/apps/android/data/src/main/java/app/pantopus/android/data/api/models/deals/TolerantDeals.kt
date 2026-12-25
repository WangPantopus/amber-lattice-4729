package app.pantopus.android.data.api.models.deals

import app.pantopus.android.data.api.models.common.TolerantJsonAdapterFactory

/**
 * A newer server may send `null` where this app has a default, or a line it can't read. A page of the deal agent's shows the
 * rest then. A person's own terms aren't here: read in part, an edit would send them back in part.
 */
internal val TolerantDeals =
    TolerantJsonAdapterFactory(
        tolerantTypes =
            setOf(
                RequirementsResponse::class.java,
                RequirementOfferDto::class.java,
                ExtraOfferDto::class.java,
                GigRequirementDto::class.java,
                CounterIncludeDto::class.java,
                BidPreviewResponse::class.java,
                BidWarningDto::class.java,
                LabeledValueDto::class.java,
                CompareBidsResponse::class.java,
                ComparedBidDto::class.java,
                ComparedRowDto::class.java,
                CounterDraftResponse::class.java,
                DealPreviewResponse::class.java,
                DealProblemDto::class.java,
                DealPageResponse::class.java,
                DealMatchDto::class.java,
                PausePreviewResponse::class.java,
                PauseCardDto::class.java,
            ),
        // Without them the page still stands: no pick, and no instruction known yet.
        optionalTypes = setOf(RecommendationDto::class.java, DealRefDto::class.java),
    )
