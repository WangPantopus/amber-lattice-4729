package app.pantopus.android.di

import app.pantopus.android.data.api.services.BookingDayApi
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import retrofit2.Retrofit
import javax.inject.Singleton

/** A day of a business's visits, on the same Retrofit as the rest (`NetworkModule` is full). */
@Module
@InstallIn(SingletonComponent::class)
object BookingDayNetworkModule {
    @Provides
    @Singleton
    fun provideBookingDayApi(retrofit: Retrofit): BookingDayApi = retrofit.create(BookingDayApi::class.java)
}
