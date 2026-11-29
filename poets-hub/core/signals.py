"""Clear the public page cache whenever something the public can see changes (Phase 8)."""
from django.conf import settings
from django.db.models.signals import post_delete, post_save
from django.dispatch import receiver

from .models import Comment, Poem
from .pagecache import invalidate_pages

# Saving a user for these reasons changes nothing the public sees (logging in, password hash upgrades,
# verifying an email), so they must not wipe the cache.
QUIET_USER_FIELDS = {'last_login', 'password', 'email_verified'}


@receiver([post_save, post_delete], sender=Poem)
@receiver([post_save, post_delete], sender=Comment)
def content_changed(sender, **kwargs):
    invalidate_pages()


@receiver(post_save, sender=settings.AUTH_USER_MODEL)
def user_changed(sender, created, update_fields, **kwargs):
    """Display name, avatar, suspension (is_active) and so on show up in public feeds."""
    if created:
        return
    if update_fields is not None and set(update_fields) <= QUIET_USER_FIELDS:
        return
    invalidate_pages()
