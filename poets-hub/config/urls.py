from django.contrib import admin
from django.urls import include, path

from accounts import views as accounts_views

urlpatterns = [
    path('admin/', admin.site.urls),
    path('accounts/', include('accounts.urls')),
    path('u/<str:username>/', accounts_views.profile, name='poet_profile'),
    path('u/<str:username>/follow/', accounts_views.follow, name='follow'),
    path('u/<str:username>/unfollow/', accounts_views.unfollow, name='unfollow'),
    path('', include('core.urls')),
]
