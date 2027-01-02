package app.pantopus.android.di

import app.pantopus.android.data.api.services.VisitRequestApi
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import retrofit2.Retrofit
import javax.inject.Singleton

/** Private requests for one more visit, on the same Retrofit as the rest (`NetworkModule` is full). */
@Module
@InstallIn(SingletonComponent::class)
object VisitRequestNetworkModule {
    @Provides
    @Singleton
    fun provideVisitRequestApi(retrofit: Retrofit): VisitRequestApi = retrofit.create(VisitRequestApi::class.java)
}
