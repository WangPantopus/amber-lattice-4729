package app.pantopus.android.data.crewday

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import app.pantopus.android.data.auth.AuthRepository
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.android.EntryPointAccessors
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.withTimeoutOrNull
import timber.log.Timber
import java.time.Duration
import java.time.Instant
import java.util.concurrent.TimeUnit

/**
 * Sends a finished Crew Day report once there is a connection, also when Android has closed the app since (as
 * `MomentUploadWorker` does for a Moment). A report that still can't go waits on the phone, and is tried again when the
 * app is opened.
 */
class CrewDayReportWorker(
    context: Context,
    params: WorkerParameters,
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val entry = EntryPointAccessors.fromApplication(applicationContext, CrewDayReportEntryPoint::class.java)
        val auth = entry.auth()
        if (auth.state.value == AuthRepository.State.Unknown) withTimeoutOrNull(RESTORE_MS) { auth.restore() }
        val homeId = inputData.getString(KEY_HOME)
        if (homeId == null) {
            if (!entry.reports().lookAfter()) WorkManager.getInstance(applicationContext).cancelUniqueWork(DAILY)
            return Result.success()
        }
        val signedIn = auth.state.value is AuthRepository.State.SignedIn
        val done = signedIn && entry.reports().deliver(homeId) == CrewDayReports.Delivery.DONE
        return when {
            done -> Result.success()
            runAttemptCount + 1 >= inputData.getInt(KEY_RUNS, MAX_RUNS) -> Result.failure()
            else -> Result.retry()
        }
    }

    companion object {
        private const val KEY_HOME = "homeId"
        private const val KEY_RUNS = "runs"
        private const val TAG = "crew-day-report"
        private const val DAILY = "crew-day-report-daily"
        private const val ENDS = "crew-day-ends-"

        /** So that a job a moment too early doesn't find the day still on. */
        private val AFTER: Duration = Duration.ofSeconds(5)

        /** How long a job started with the app closed waits for the saved session. */
        private const val RESTORE_MS = 20_000L

        /** With the waits doubling from half a minute, about a day. */
        private const val MAX_RUNS = 12
        private const val BACKOFF_SECONDS = 30L

        /** A stop is tried again half a minute later than the time before, for most of a day. */
        private const val STOP_RUNS = 60

        private fun name(homeId: String) = "crew-day-report-$homeId"

        private fun stopName(homeId: String) = "crew-day-stop-$homeId"

        /** Gives the report its job, which runs once there is a connection; one already waiting is kept. */
        fun schedule(
            context: Context,
            homeId: String,
        ) {
            val request =
                OneTimeWorkRequestBuilder<CrewDayReportWorker>()
                    .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, BACKOFF_SECONDS, TimeUnit.SECONDS)
                    .setInputData(workDataOf(KEY_HOME to homeId))
                    .addTag(TAG)
                    .build()
            runCatching { WorkManager.getInstance(context).enqueueUniqueWork(name(homeId), ExistingWorkPolicy.KEEP, request) }
                .onFailure { Timber.w(it, "Couldn't give a Crew Day report its job") }
        }

        /** A stop has a job of its own, so it never waits out the pauses of a report. [fresh]: begun again at a person's tap. */
        fun scheduleStop(
            context: Context,
            homeId: String,
            fresh: Boolean,
        ) {
            val policy = if (fresh) ExistingWorkPolicy.REPLACE else ExistingWorkPolicy.KEEP
            val request =
                OneTimeWorkRequestBuilder<CrewDayReportWorker>()
                    .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                    .setBackoffCriteria(BackoffPolicy.LINEAR, BACKOFF_SECONDS, TimeUnit.SECONDS)
                    .setInputData(workDataOf(KEY_HOME to homeId, KEY_RUNS to STOP_RUNS))
                    .addTag(TAG)
                    .build()
            runCatching { WorkManager.getInstance(context).enqueueUniqueWork(stopName(homeId), policy, request) }
                .onFailure { Timber.w(it, "Couldn't give a Crew Day stop its job") }
        }

        fun cancelStop(
            context: Context,
            homeId: String,
        ) {
            runCatching { WorkManager.getInstance(context).cancelUniqueWork(stopName(homeId)) }
        }

        /** Looks after what this phone keeps once a day, until there is nothing: a report is never forgotten there. */
        fun lookAfter(context: Context) {
            val request = PeriodicWorkRequestBuilder<CrewDayReportWorker>(1, TimeUnit.DAYS).setInitialDelay(1, TimeUnit.DAYS).build()
            runCatching { WorkManager.getInstance(context).enqueueUniquePeriodicWork(DAILY, ExistingPeriodicWorkPolicy.KEEP, request) }
                .onFailure { Timber.w(it, "Couldn't look after the Crew Day reports on this phone") }
        }

        /** The same at these times, so that what goes with the end of a day goes then, also with the app closed. */
        fun lookAfterAt(
            context: Context,
            times: Set<Instant>,
        ) {
            val now = Instant.now()
            times.filter { it > now }.forEach { time ->
                val request =
                    OneTimeWorkRequestBuilder<CrewDayReportWorker>()
                        .setInitialDelay(Duration.between(now, time).plus(AFTER))
                        .addTag(TAG)
                        .build()
                runCatching {
                    WorkManager.getInstance(context).enqueueUniqueWork("$ENDS${time.epochSecond}", ExistingWorkPolicy.KEEP, request)
                }.onFailure { Timber.w(it, "Couldn't look after the end of a Crew Day on this phone") }
            }
        }

        fun cancel(
            context: Context,
            homeId: String,
        ) {
            runCatching { WorkManager.getInstance(context).cancelUniqueWork(name(homeId)) }
        }

        fun cancelAll(context: Context) {
            runCatching { WorkManager.getInstance(context).cancelAllWorkByTag(TAG) }
        }
    }
}

/** What the job needs from the app, which Android may have just started for it. */
@EntryPoint
@InstallIn(SingletonComponent::class)
interface CrewDayReportEntryPoint {
    fun reports(): CrewDayReports

    fun auth(): AuthRepository
}
