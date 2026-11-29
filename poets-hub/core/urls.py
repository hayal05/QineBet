from django.urls import path

from . import views

app_name = 'core'

urlpatterns = [
    path('', views.home, name='home'),
    path('health', views.health, name='health'),
    path('explore/', views.coming_soon, {'title': 'Explore'}, name='explore'),
    path('publish/', views.publish, name='publish'),
    path('poems/mine/', views.my_poems, name='my_poems'),
    path('poem/<int:pk>/', views.poem_detail, name='poem'),
    path('poem/<int:pk>/edit/', views.poem_edit, name='poem_edit'),
    path('poem/<int:pk>/delete/', views.poem_delete, name='poem_delete'),
    path('poem/<int:pk>/heart/', views.heart, name='heart'),
    path('poem/<int:pk>/unheart/', views.unheart, name='unheart'),
    path('poem/<int:pk>/bookmark/', views.bookmark, name='bookmark'),
    path('poem/<int:pk>/unbookmark/', views.unbookmark, name='unbookmark'),
    path('poem/<int:pk>/comments/', views.poem_comments, name='poem_comments'),
    path('poem/<int:pk>/comments/add/', views.comment_add, name='comment_add'),
    path('comment/<int:pk>/delete/', views.comment_delete, name='comment_delete'),
    path('poem/<int:pk>/report/', views.report_poem, name='report_poem'),
    path('comment/<int:pk>/report/', views.report_comment, name='report_comment'),
    path('terms/', views.terms, name='terms'),
    path('privacy/', views.privacy, name='privacy'),
    path('bookmarks/', views.bookmarks, name='bookmarks'),
    path('profile/', views.my_profile, name='profile'),
    path('styleguide/', views.styleguide, name='styleguide'),
]
