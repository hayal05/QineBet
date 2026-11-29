from django.contrib import admin, messages
from django.contrib.auth.admin import UserAdmin

from core.pagecache import invalidate_pages

from .models import User


@admin.register(User)
class PoetAdmin(UserAdmin):
    list_display = ('username', 'email', 'email_verified', 'is_active', 'date_joined')
    list_filter = ('email_verified', 'is_active', 'is_staff')
    search_fields = ('username', 'email', 'display_name')
    fieldsets = UserAdmin.fieldsets + (
        ('Poet profile', {'fields': ('display_name', 'bio', 'location', 'avatar_url',
                                     'cover_url', 'email_verified')}),
    )

    actions = ['suspend_users', 'reactivate_users']

    @admin.action(description='Suspend selected users (they are logged out and their content disappears)')
    def suspend_users(self, request, queryset):
        # Never suspend superusers or yourself.
        count = queryset.exclude(is_superuser=True).exclude(pk=request.user.pk).update(is_active=False)
        invalidate_pages()  # update() sends no signal; their content must vanish at once
        self.message_user(request, f'Suspended {count} user(s).', messages.SUCCESS)

    @admin.action(description='Reactivate selected users')
    def reactivate_users(self, request, queryset):
        count = queryset.update(is_active=True)
        invalidate_pages()
        self.message_user(request, f'Reactivated {count} user(s).', messages.SUCCESS)
