package app.pantopus.android.di

import app.pantopus.android.data.api.models.scheduling.CancellationPolicyValueJsonAdapter
import app.pantopus.android.data.api.models.scheduling.ReviewedBookingJsonAdapter
import com.squareup.moshi.Moshi

/** What bookings read and write in their own way; `NetworkModule` takes them in together. */
internal fun Moshi.Builder.addScheduling(): Moshi.Builder =
    this
        // Booking page `cancellation_policy`: a preset name, free text or an object (jsonb).
        .add(CancellationPolicyValueJsonAdapter())
        // The booking a change was decided on: nobody having it goes out as explicit JSON null.
        .add(ReviewedBookingJsonAdapter())
