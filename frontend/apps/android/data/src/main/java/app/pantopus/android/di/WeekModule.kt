package app.pantopus.android.di

import app.pantopus.android.data.api.services.WeekApi
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import retrofit2.Retrofit
import javax.inject.Singleton

/** "Your week" (`your_week`). [NetworkModule] has no room left for another service. */
@Module
@InstallIn(SingletonComponent::class)
object WeekModule {
    @Provides
    @Singleton
    fun provideWeekApi(retrofit: Retrofit): WeekApi = retrofit.create(WeekApi::class.java)
}
