package app.pantopus.android.di

import app.pantopus.android.data.api.services.WalkInLineApi
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import retrofit2.Retrofit
import javax.inject.Singleton

/** A shop's walk-in line, on the same Retrofit as the rest (`NetworkModule` is full). */
@Module
@InstallIn(SingletonComponent::class)
object WalkInLineNetworkModule {
    @Provides
    @Singleton
    fun provideWalkInLineApi(retrofit: Retrofit): WalkInLineApi = retrofit.create(WalkInLineApi::class.java)
}
