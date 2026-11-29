from django.contrib.auth.models import AbstractUser
from django.core.validators import RegexValidator
from django.db import models

username_validator = RegexValidator(
    r'^[a-z0-9_]{3,30}$',
    'Use 3-30 lowercase letters, numbers or underscores.',
)


class User(AbstractUser):
    """Poet account. Username (the @handle) and email are always stored lowercase."""

    username = models.CharField(
        max_length=30, unique=True, validators=[username_validator],
        error_messages={'unique': 'That username is taken.'},
    )
    email = models.EmailField(
        unique=True, error_messages={'unique': 'An account with that email already exists.'},
    )
    display_name = models.CharField(max_length=60, blank=True)
    bio = models.CharField(max_length=200, blank=True)
    location = models.CharField(max_length=60, blank=True)
    avatar_url = models.URLField(blank=True)
    cover_url = models.URLField(blank=True)
    email_verified = models.BooleanField(default=False)

    @property
    def name(self):
        return self.display_name or self.username

    def save(self, *args, **kwargs):
        self.username = (self.username or '').lower()
        self.email = (self.email or '').lower()
        super().save(*args, **kwargs)

    def __str__(self):
        return self.username
