package app.pantopus.android.ui.screens.homes.members

import app.pantopus.android.data.api.services.HomeMemberRemovalApi
import app.pantopus.android.data.homes.APIHomeMemberRemovalTransport
import app.pantopus.android.data.homes.HomeCreationScope
import app.pantopus.android.data.homes.HomeMemberRemovalCodec
import app.pantopus.android.data.homes.PersistentPendingHomeMemberRemovalStore
import app.pantopus.android.data.store.ScreenStore
import app.pantopus.android.data.store.StoreTopics
import app.pantopus.android.ui.screens.homes.claim_review.HomeClaimSessionScope
import app.pantopus.android.ui.screens.homes.claim_review.HomeClaimSessionScopeFactory
import com.squareup.moshi.Moshi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import retrofit2.Retrofit
import javax.inject.Inject

class HomeMemberRemovalFactory
    @Inject
    constructor(
        private val store: PersistentPendingHomeMemberRemovalStore,
        private val retrofit: Retrofit,
        private val sessions: HomeClaimSessionScopeFactory,
        private val screens: ScreenStore,
        moshi: Moshi,
    ) {
        val codec = HomeMemberRemovalCodec(moshi)
        private val api = retrofit.create(HomeMemberRemovalApi::class.java)
        private val transport = APIHomeMemberRemovalTransport(api, codec, ::removalFinished)

        /**
         * The household changed: the Home's stored screens read again. For the person who left, so do their list of
         * homes, which decides what Place opens on, and Today.
         */
        private fun removalFinished(homeId: String) {
            screens.markStale("home:$homeId")
            screens.markStale(StoreTopics.HOMES)
            screens.markStale(StoreTopics.TODAY)
        }

        fun session(scope: CoroutineScope): HomeClaimSessionScope = sessions.create(scope)

        /** Whether [actorId] has a member removal saved on this device; storage that can't be read counts as saved. */
        suspend fun hasSaved(actorId: String): Boolean =
            runCatching { store.read(HomeCreationScope(retrofit.baseUrl().toString(), actorId.lowercase())) != null }
                .getOrElse { error -> if (error is CancellationException) throw error else true }

        fun create(session: HomeClaimSessionScope) =
            HomeMemberRemovalCoordinator(
                HomeCreationScope(retrofit.baseUrl().toString(), session.actorId.orEmpty().lowercase()),
                store,
                codec,
                transport,
                session::requireCurrent,
            )
    }
