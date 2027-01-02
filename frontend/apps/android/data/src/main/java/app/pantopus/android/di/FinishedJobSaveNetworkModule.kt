package app.pantopus.android.di

import app.pantopus.android.data.api.services.FinishedJobSaveApi
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import retrofit2.Retrofit
import javax.inject.Singleton

/** "Save to my home" for finished tasks and requests, on the same Retrofit as the rest (`NetworkModule` is full). */
@Module
@InstallIn(SingletonComponent::class)
object FinishedJobSaveNetworkModule {
    @Provides
    @Singleton
    fun provideFinishedJobSaveApi(retrofit: Retrofit): FinishedJobSaveApi = retrofit.create(FinishedJobSaveApi::class.java)
}
