package app.pantopus.android.data.api.models.deals

import app.pantopus.android.data.api.models.common.TolerantJsonAdapterFactory
import app.pantopus.android.data.api.models.listing_offers.ListingConfirmDto
import app.pantopus.android.data.api.models.listing_offers.ListingOfferViewDto

/**
 * A newer server may send `null` where this app has a default, or a line it can't read. A page of the deal agent's shows the
 * rest then. A person's own terms aren't here: read in part, an edit would send them back in part. Nor are a bid, a step of a
 * discussion, a thing either includes or a line of money: one that silently isn't there would make the page untrue, so it says
 * it couldn't load.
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
                CompareBidsResponse::class.java,
                CounterDraftResponse::class.java,
                DealPreviewResponse::class.java,
                DealProblemDto::class.java,
                DealPageResponse::class.java,
                DealMatchDto::class.java,
                DealYesDto::class.java,
                PausePreviewResponse::class.java,
                PauseCardDto::class.java,
                DealLevelDto::class.java,
                DealCoversDto::class.java,
                DealCoverDto::class.java,
                WouldOfferDto::class.java,
                TalkDto::class.java,
                TalkOfferDto::class.java,
                TalkControlDto::class.java,
                TalkAskDto::class.java,
                TalkRowDto::class.java,
                TalkChoiceDto::class.java,
                TalkReasonDto::class.java,
                TalkListResponse::class.java,
                TalkPreviewResponse::class.java,
                FactListDto::class.java,
                FactRowDto::class.java,
                ItemBlockDto::class.java,
                MissingFactDto::class.java,
                OfferFormDto::class.java,
                ItemTermsDto::class.java,
                ItemWayDto::class.java,
                OfferReviewDto::class.java,
                OfferWarningDto::class.java,
                ItemChangeDto::class.java,
                OfferControlDto::class.java,
                OfferInboxDto::class.java,
                AskSellerResponse::class.java,
                AskedDto::class.java,
                ItemQuestionsDto::class.java,
                ItemQuestionDto::class.java,
                QuestionWayDto::class.java,
                QuestionPublishDto::class.java,
                QuestionDoneDto::class.java,
                ItemPreviewResponse::class.java,
                DealBadgeDto::class.java,
                SuggestedDto::class.java,
                DealCardDto::class.java,
                DealProgressDto::class.java,
                DealFactDto::class.java,
                DealSumDto::class.java,
                BookedBidDto::class.java,
                ReservationDto::class.java,
                TitledLineDto::class.java,
                HelperReservedDto::class.java,
                ItemGoalDto::class.java,
                ItemMatchDto::class.java,
                MatchMissingDto::class.java,
                GoalOfferDto::class.java,
                ItemTalkDto::class.java,
                ItemTalkOfferDto::class.java,
                ItemTalkListDto::class.java,
                ItemTalkPreviewDto::class.java,
            ),
        // Without them the page still stands: no pick, no instruction known yet, no discussion.
        optionalTypes =
            setOf(
                RecommendationDto::class.java,
                DealRefDto::class.java,
                DealTypicalDto::class.java,
                TalkProposeDto::class.java,
                BidTalkDto::class.java,
                TalkStartDto::class.java,
                // A listing whose facts can't be read is drawn without them.
                ItemBlockDto::class.java,
                OfferPickDto::class.java,
                // Of something free the server says `false`; without it the page shows the offer's own rows.
                OfferMoneyDto::class.java,
                OfferEvidenceDto::class.java,
                ItemProposalDto::class.java,
                ItemTalkRefDto::class.java,
                ItemTalkStartDto::class.java,
                ItemTalkProposeDto::class.java,
                DealProgressDto::class.java,
                DealCardDto::class.java,
                DealThingDto::class.java,
                DealSumDto::class.java,
                BookedBidDto::class.java,
                DealBadgeDto::class.java,
                SuggestedDto::class.java,
                // Today's offers stand without what `deal_items` says about them.
                ListingOfferViewDto::class.java,
                ListingConfirmDto::class.java,
            ),
    )
