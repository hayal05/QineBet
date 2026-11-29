import math

from django.conf import settings
from django.db import models
from django.db.models import F, Q
from django.urls import reverse
from django.utils import timezone
from django.utils.text import Truncator

from .pagecache import invalidate_pages


class Poem(models.Model):
    DRAFT = 'draft'
    PUBLISHED = 'published'
    STATUS_CHOICES = [(DRAFT, 'Draft'), (PUBLISHED, 'Published')]

    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='poems')
    title = models.CharField(max_length=120)
    text = models.TextField()
    tag = models.CharField(max_length=30, blank=True)
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=DRAFT)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    published_at = models.DateTimeField(null=True, blank=True)
    is_featured = models.BooleanField(default=False, help_text='Shown at the top of Home. Only one poem can be featured.')
    is_hidden = models.BooleanField(default=False, help_text='Hidden by a moderator. Only the author and staff can still open it.')

    class Meta:
        indexes = [models.Index(fields=['status', '-published_at'], name='poem_status_pub_idx')]

    def __str__(self):
        return self.title

    def get_absolute_url(self):
        return reverse('core:poem', args=[self.pk])

    def save(self, *args, **kwargs):
        super().save(*args, **kwargs)
        if self.is_featured:  # only one featured poem at a time
            Poem.objects.filter(is_featured=True).exclude(pk=self.pk).update(is_featured=False)
            invalidate_pages()  # the update() above sends no signal, so clear again after it

    @property
    def is_published(self):
        return self.status == self.PUBLISHED

    @property
    def read_minutes(self):
        words = len(self.text.split())
        return max(1, math.ceil(words / 200))

    @property
    def share_description(self):
        """First lines of the poem on one line (for link previews). Line breaks become ' / '."""
        lines = [line.strip() for line in self.text.splitlines() if line.strip()][:4]
        return Truncator(' / '.join(lines)).chars(160)

    def publish(self):
        """Mark as published. Keeps the first publish date if it was published before."""
        self.status = self.PUBLISHED
        if self.published_at is None:
            self.published_at = timezone.now()

    def unpublish(self):
        self.status = self.DRAFT


class Follow(models.Model):
    follower = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='following')
    followed = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='followers')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=['follower', 'followed'], name='unique_follow'),
            models.CheckConstraint(condition=~Q(follower=F('followed')), name='no_self_follow'),
        ]

    def __str__(self):
        return f'{self.follower} follows {self.followed}'


class Heart(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='hearts')
    poem = models.ForeignKey(Poem, on_delete=models.CASCADE, related_name='hearts')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['user', 'poem'], name='unique_heart')]
        indexes = [models.Index(fields=['poem', 'created_at'], name='heart_poem_created_idx')]


class Bookmark(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='bookmarks')
    poem = models.ForeignKey(Poem, on_delete=models.CASCADE, related_name='bookmarks')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['user', 'poem'], name='unique_bookmark')]
        indexes = [models.Index(fields=['user', '-created_at'], name='bookmark_user_created_idx')]


class Comment(models.Model):
    """A comment on a poem. One level of replies: a reply's parent is always a top-level comment."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='comments')
    poem = models.ForeignKey(Poem, on_delete=models.CASCADE, related_name='comments')
    parent = models.ForeignKey('self', null=True, blank=True, on_delete=models.CASCADE, related_name='replies')
    text = models.TextField(max_length=1000)
    is_hidden = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=['poem', 'created_at'], name='comment_poem_created_idx')]

    def save(self, *args, **kwargs):
        super().save(*args, **kwargs)
        if self.is_hidden and self.parent_id is None:  # hiding a comment hides its replies too
            self.replies.filter(is_hidden=False).update(is_hidden=True)


class Report(models.Model):
    """A reader's report of a poem or a comment. A moderator handles it in the admin."""
    SPAM, ABUSE, HATE, COPYRIGHT, OTHER = 'spam', 'abuse', 'hate', 'copyright', 'other'
    REASON_CHOICES = [
        (SPAM, 'Spam or advertising'),
        (ABUSE, 'Harassment or abuse'),
        (HATE, 'Hateful or violent content'),
        (COPYRIGHT, "Someone else's work"),
        (OTHER, 'Something else'),
    ]
    OPEN, RESOLVED, DISMISSED = 'open', 'resolved', 'dismissed'
    STATUS_CHOICES = [(OPEN, 'Open'), (RESOLVED, 'Resolved'), (DISMISSED, 'Dismissed')]

    reporter = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='reports')
    poem = models.ForeignKey(Poem, null=True, blank=True, on_delete=models.CASCADE, related_name='reports')
    comment = models.ForeignKey(Comment, null=True, blank=True, on_delete=models.CASCADE, related_name='reports')
    reason = models.CharField(max_length=12, choices=REASON_CHOICES)
    note = models.CharField(max_length=300, blank=True)
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=OPEN)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=(Q(poem__isnull=False, comment__isnull=True) | Q(poem__isnull=True, comment__isnull=False)),
                name='report_one_target'),
            models.UniqueConstraint(fields=['reporter', 'poem'], condition=Q(poem__isnull=False), name='unique_poem_report'),
            models.UniqueConstraint(fields=['reporter', 'comment'], condition=Q(comment__isnull=False), name='unique_comment_report'),
        ]
        indexes = [models.Index(fields=['status', '-created_at'], name='report_status_idx')]

    @property
    def target(self):
        return self.poem or self.comment

    @property
    def target_author(self):
        return self.poem.author if self.poem_id else self.comment.user

    def __str__(self):
        return f'Report #{self.pk}'
