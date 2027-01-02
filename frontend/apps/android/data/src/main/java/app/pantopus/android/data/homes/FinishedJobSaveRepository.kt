package app.pantopus.android.data.homes

import app.pantopus.android.data.api.models.homes.FinishedJobHomeDto
import app.pantopus.android.data.api.models.homes.FinishedJobSaveBody
import app.pantopus.android.data.api.models.homes.FinishedJobSaveDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.services.FinishedJobSaveApi
import app.pantopus.android.data.crewday.crewDayCall
import javax.inject.Inject
import javax.inject.Singleton

/** What was finished, and where its `home-save` answers. */
sealed interface FinishedJob {
    val id: String

    /** A task. Its person says which home it was for. */
    data class Task(
        override val id: String,
    ) : FinishedJob

    /** A request. Its home is its own. */
    data class Request(
        override val id: String,
        val home: FinishedJobHomeDto,
    ) : FinishedJob
}

/** "Save to my home": a finished job goes into a home's record only when its person read what is saved and pressed Save. */
@Singleton
class FinishedJobSaveRepository
    @Inject
    constructor(
        private val api: FinishedJobSaveApi,
    ) {
        /** Where a finished task can go, or where it is. */
        suspend fun homes(gigId: String): NetworkResult<FinishedJobSaveDto> = crewDayCall { api.task(gigId) }

        /** Everything that would be saved in [home], and how many others can read it there. */
        suspend fun preview(
            job: FinishedJob,
            home: FinishedJobHomeDto,
        ): NetworkResult<FinishedJobSaveDto> =
            crewDayCall {
                when (job) {
                    is FinishedJob.Task -> api.task(job.id, home.id)
                    is FinishedJob.Request -> api.request(job.id)
                }
            }

        suspend fun save(
            job: FinishedJob,
            home: FinishedJobHomeDto,
            review: String,
            showPrice: Boolean,
        ): NetworkResult<FinishedJobSaveDto> =
            crewDayCall {
                when (job) {
                    is FinishedJob.Task -> api.saveTask(job.id, FinishedJobSaveBody(review, homeId = home.id, showPrice = showPrice))
                    is FinishedJob.Request -> api.saveRequest(job.id, FinishedJobSaveBody(review))
                }
            }
    }
