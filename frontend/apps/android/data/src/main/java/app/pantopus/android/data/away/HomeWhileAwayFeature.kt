package app.pantopus.android.data.away

import android.content.Context
import app.pantopus.android.data.api.services.MomentsApi
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.takencare.InnerSwitch
import app.pantopus.android.data.takencare.TakenCareFeature
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton

/**
 * "Home while you're away" (`home_while_away`; docs/product/autopilot-v2/16-home-while-away-contract.md, section 3): the way
 * to its page, under the travel dates. The page itself asks the server: what was paused from it can still be turned on
 * when the switch is off again.
 */
@Singleton
class HomeWhileAwayFeature
    @Inject
    constructor(
        api: MomentsApi,
        auth: AuthRepository,
        takenCare: TakenCareFeature,
        @ApplicationContext context: Context,
    ) : InnerSwitch(api, auth, takenCare, context, flag = "home_while_away", prefs = "pantopus.homeWhileAway.flag")
