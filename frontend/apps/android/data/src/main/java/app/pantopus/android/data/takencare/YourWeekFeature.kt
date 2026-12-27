package app.pantopus.android.data.takencare

import android.content.Context
import app.pantopus.android.data.api.services.MomentsApi
import app.pantopus.android.data.auth.AuthRepository
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton

/**
 * "Your week" (`your_week`; docs/product/autopilot-v2/12-your-week-contract.md, section 3): its page, and asking someone
 * at home from it. A request already sent is answered in the chat with this switch on or off.
 */
@Singleton
class YourWeekFeature
    @Inject
    constructor(
        api: MomentsApi,
        auth: AuthRepository,
        takenCare: TakenCareFeature,
        @ApplicationContext context: Context,
    ) : InnerSwitch(api, auth, takenCare, context, flag = "your_week", prefs = "pantopus.yourWeek.flag")
