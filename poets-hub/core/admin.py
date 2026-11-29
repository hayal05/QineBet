from django.contrib import admin, messages

from .models import Comment, Poem, Report
from .pagecache import invalidate_pages


@admin.action(description='Hide selected (moderator)')
def hide(modeladmin, request, queryset):
    for obj in queryset:  # save() so a hidden comment also hides its replies
        obj.is_hidden = True
        obj.save()


@admin.action(description='Unhide selected')
def unhide(modeladmin, request, queryset):
    queryset.update(is_hidden=False)
    invalidate_pages()  # update() sends no signal


@admin.register(Poem)
class PoemAdmin(admin.ModelAdmin):
    list_display = ('title', 'author', 'status', 'is_featured', 'is_hidden', 'published_at')
    list_filter = ('status', 'is_featured', 'is_hidden')
    search_fields = ('title', 'author__username')
    actions = [hide, unhide]


@admin.register(Comment)
class CommentAdmin(admin.ModelAdmin):
    list_display = ('short_text', 'user', 'poem', 'is_hidden', 'created_at')
    list_filter = ('is_hidden',)
    search_fields = ('text', 'user__username')
    actions = [hide, unhide]

    @admin.display(description='Comment')
    def short_text(self, obj):
        return obj.text[:60]


def _close(report, status):
    report.status = status
    report.save(update_fields=['status'])


@admin.register(Report)
class ReportAdmin(admin.ModelAdmin):
    """One-click moderation: pick reports, then hide the content (and optionally suspend the author)."""
    list_display = ('id', 'kind', 'content', 'reason', 'status', 'reporter', 'created_at')
    list_filter = ('status', 'reason')
    list_select_related = ('poem', 'comment', 'reporter')
    readonly_fields = ('reporter', 'poem', 'comment', 'reason', 'note', 'created_at')
    actions = ['hide_content', 'hide_and_suspend_author', 'dismiss']

    @admin.display(description='Type')
    def kind(self, obj):
        return 'Poem' if obj.poem_id else 'Comment'

    @admin.display(description='Content')
    def content(self, obj):
        target = obj.target
        return (target.title if obj.poem_id else target.text)[:60]

    def _hide_target(self, report):
        target = report.target
        target.is_hidden = True
        target.save()

    @admin.action(description='Hide the reported content and mark resolved')
    def hide_content(self, request, queryset):
        count = 0
        for report in queryset.filter(status=Report.OPEN):
            self._hide_target(report)
            _close(report, Report.RESOLVED)
            count += 1
        self.message_user(request, f'Hid content for {count} report(s).', messages.SUCCESS)

    @admin.action(description='Hide the content, suspend its author, and mark resolved')
    def hide_and_suspend_author(self, request, queryset):
        count = 0
        for report in queryset.filter(status=Report.OPEN):
            self._hide_target(report)
            author = report.target_author
            if not author.is_superuser:  # never lock out the admins by accident
                author.is_active = False
                author.save(update_fields=['is_active'])
            _close(report, Report.RESOLVED)
            count += 1
        self.message_user(request, f'Handled {count} report(s).', messages.SUCCESS)

    @admin.action(description='Dismiss (no action needed)')
    def dismiss(self, request, queryset):
        for report in queryset.filter(status=Report.OPEN):
            _close(report, Report.DISMISSED)
