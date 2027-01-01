package app.pantopus.android.di

import app.pantopus.android.data.api.services.CrewDayCrewApi
import app.pantopus.android.data.api.services.CrewDayOpenedApi
import app.pantopus.android.data.api.services.CrewDaysApi
import app.pantopus.android.data.api.services.CrewTeamsApi
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import retrofit2.Retrofit
import javax.inject.Named
import javax.inject.Singleton

/** Crew Day's APIs: a household's, and the crew's. */
@Module
@InstallIn(SingletonComponent::class)
object CrewDayNetworkModule {
    /** Through the client that carries no account and no device id. */
    @Provides @Singleton
    fun provideCrewDayOpenedApi(
        @Named(PUBLIC_SCHEDULING) retrofit: Retrofit,
    ): CrewDayOpenedApi = retrofit.create(CrewDayOpenedApi::class.java)

    @Provides @Singleton
    fun provideCrewDaysApi(retrofit: Retrofit): CrewDaysApi = retrofit.create(CrewDaysApi::class.java)

    @Provides @Singleton
    fun provideCrewDayCrewApi(retrofit: Retrofit): CrewDayCrewApi = retrofit.create(CrewDayCrewApi::class.java)

    @Provides @Singleton
    fun provideCrewTeamsApi(retrofit: Retrofit): CrewTeamsApi = retrofit.create(CrewTeamsApi::class.java)
}
