package app.pantopus.android.data.moments.deck

import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.data.pulse.PulseReinventedFeature
import app.pantopus.android.data.pulse.StudioRepository
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import retrofit2.Retrofit
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path
import javax.inject.Inject
import javax.inject.Singleton

/*
 * "Pulse, reinvented" phase 2, the step deck (PHASE-2 piece 7; CONTRACT 7g; the iPhone's `MomentDeckDTOs.swift`): two to
 * four photo or video Moments of one recipe or repair, posted one by one as several picked together are, each with its
 * own caption and its own voice tip. Only a reader whose switch is on gets `deck` on a Moment; everyone else, and every
 * app in the stores, gets ordinary photo and video Moments. "Save the steps" keeps only the steps' words in the reader's
 * field guide, never a picture or a sound.
 */

/** A step's deck, as a Moment's answer carries it: the steps posted so far that this reader may see, in order. */
@JsonClass(generateAdapter = true)
data class MomentDeckDto(
    val id: String = "",
    val index: Int = 0,
    val count: Int = 0,
    /** The steps' Moment ids, in step order (only those this reader may see). */
    val steps: List<String> = emptyList(),
)

/** One step's words in a saved deck: its caption and its voice tip's words. */
@JsonClass(generateAdapter = true)
data class MomentSavedStepDto(
    val index: Int = 0,
    val caption: String? = null,
    val words: String? = null,
)

/** One deck in the reader's field guide. */
@JsonClass(generateAdapter = true)
data class MomentSavedDeckDto(
    @Json(name = "deck_id") val deckId: String? = null,
    @Json(name = "first_moment_id") val firstMomentId: String = "",
    @Json(name = "saved_at") val savedAt: String? = null,
    val steps: List<MomentSavedStepDto> = emptyList(),
    /** The reader may open the deck now (or its author kept it); a faded deck's words stay. */
    val open: Boolean = false,
)

/** `POST …/deck/save`'s answer. */
@JsonClass(generateAdapter = true)
data class MomentDeckSaveAnswer(
    val saved: MomentSavedDeckDto? = null,
)

/** The decks of `GET /api/reinvented/field-guide` (its cards are the field cards' own read). */
@JsonClass(generateAdapter = true)
data class MomentSavedDecksPage(
    val decks: List<MomentSavedDeckDto> = emptyList(),
)

interface MomentDeckApi {
    /** "Save the steps" (any step the reader may open): keeps the deck's words in the reader's field guide. */
    @POST("api/reinvented/moments/{id}/deck/save")
    suspend fun save(
        @Path("id") id: String,
    ): MomentDeckSaveAnswer

    /** Lets the saved steps go (204). */
    @DELETE("api/reinvented/moments/{id}/deck/save")
    suspend fun letGo(
        @Path("id") id: String,
    )

    @GET("api/reinvented/field-guide")
    suspend fun guide(): MomentSavedDecksPage
}

@Module
@InstallIn(SingletonComponent::class)
object MomentDeckModule {
    @Provides
    @Singleton
    fun provideMomentDeckApi(retrofit: Retrofit): MomentDeckApi = retrofit.create(MomentDeckApi::class.java)
}

/** The step deck's reads and writes; "the switch is off" from the server turns the new screens back at once. */
@Singleton
class MomentDeckRepository
    @Inject
    constructor(
        private val api: MomentDeckApi,
        private val feature: PulseReinventedFeature,
    ) {
        /** Keeps ([keep]) or lets go of the deck of the step [momentId]. */
        suspend fun save(
            momentId: String,
            keep: Boolean,
        ): NetworkResult<Unit> =
            guarded {
                if (keep) api.save(momentId) else api.letGo(momentId)
                Unit
            }

        /** The decks the reader saved, each step's words in step order. */
        suspend fun saved(): NetworkResult<List<MomentSavedDeckDto>> =
            guarded {
                api
                    .guide()
                    .decks
                    .filter { it.firstMomentId.isNotBlank() }
                    .map { deck -> deck.copy(steps = deck.steps.sortedBy { it.index }) }
            }

        private suspend fun <T> guarded(call: suspend () -> T): NetworkResult<T> {
            val answer = safeApiCall { call() }
            if (answer is NetworkResult.Failure && answer.error.serverCode == StudioRepository.SWITCH_OFF) feature.refusedOff()
            return answer
        }
    }
