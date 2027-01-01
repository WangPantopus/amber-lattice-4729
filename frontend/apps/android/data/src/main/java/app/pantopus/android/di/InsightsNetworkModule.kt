package app.pantopus.android.di

import app.pantopus.android.data.api.services.OwnInsightsApi
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import retrofit2.Retrofit
import javax.inject.Singleton

/** A person's own insights: their money, and what happened to what they shared. */
@Module
@InstallIn(SingletonComponent::class)
object InsightsNetworkModule {
    @Provides
    @Singleton
    fun provideOwnInsightsApi(retrofit: Retrofit): OwnInsightsApi = retrofit.create(OwnInsightsApi::class.java)
}
