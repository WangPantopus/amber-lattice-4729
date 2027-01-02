package app.pantopus.android.di

import app.pantopus.android.data.api.services.LocalRequestsApi
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import retrofit2.Retrofit
import javax.inject.Singleton

/** New public tasks shown to a business that asked for such work. */
@Module
@InstallIn(SingletonComponent::class)
object LocalRequestsNetworkModule {
    @Provides @Singleton
    fun provideLocalRequestsApi(retrofit: Retrofit): LocalRequestsApi = retrofit.create(LocalRequestsApi::class.java)
}
