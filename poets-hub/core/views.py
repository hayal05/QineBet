from types import SimpleNamespace

from django.conf import settings
from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.core.paginator import Paginator
from django.db.models import Count, Exists, OuterRef, Prefetch, Q, Subquery
from django.http import Http404, HttpResponse
from django.utils import timezone
from datetime import timedelta
from django.views.decorators.http import require_POST
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.cache import never_cache

from . import ratelimit
from .forms import CommentForm, PoemForm, ReportForm
from .models import Bookmark, Comment, Follow, Heart, Poem, Report
from .pagecache import cache_public_page

HOME_TABS = [
    ('for-you', 'For You'),
    ('following', 'Following'),
    ('trending', 'Trending'),
    ('latest', 'Latest'),
]


@never_cache
def health(request):
    """Used by the uptime bot. Must never touch the database."""
    return HttpResponse('ok', content_type='text/plain')


FEED_PAGE_SIZE = 10


def _visible_poems():
    """Published poems that moderators have not hidden, by accounts that are not suspended."""
    return Poem.objects.filter(status=Poem.PUBLISHED, is_hidden=False, author__is_active=True)


def _published():
    return (_visible_poems().select_related('author')
            .annotate(heart_count=Count('hearts', distinct=True),
                      comment_count=Count('comments', filter=Q(comments__is_hidden=False, comments__user__is_active=True),
                                          distinct=True))
            .order_by('-published_at', '-id'))


def _recent_hearts():
    cutoff = timezone.now() - timedelta(days=7)
    return Count('hearts', filter=Q(hearts__created_at__gte=cutoff), distinct=True)


def feed_queryset(tab, user):
    """Poems for a Home tab."""
    if tab == 'latest':
        return _published()
    if tab == 'following':
        if not user.is_authenticated:
            return Poem.objects.none()
        return _published().filter(author__followers__follower=user)
    qs = _published().annotate(recent_hearts=_recent_hearts())
    if tab == 'trending':  # most hearts in the last 7 days
        return qs.filter(recent_hearts__gt=0).order_by('-recent_hearts', '-published_at', '-id')
    # for-you: followed poets first, then popular this week, then newest
    order = ['-recent_hearts', '-published_at', '-id']
    if user.is_authenticated:
        followed = Follow.objects.filter(follower=user, followed=OuterRef('author'))
        qs = qs.annotate(is_followed=Exists(followed))
        order = ['-is_followed'] + order
    return qs.order_by(*order)


def _home_params(request):
    """The tab and page number a Home request asks for, cleaned up. Also the page-cache key."""
    keys = [key for key, _ in HOME_TABS]
    active = request.GET.get('tab')
    if active not in keys:
        active = keys[0]
    number = request.GET.get('page', '')
    if not (number.isascii() and number.isdigit() and len(number) <= 4):
        number = '1'  # same page the paginator would fall back to; keeps the cache key set small
    return active, number


@cache_public_page(lambda request: 'home:%s:%s' % _home_params(request))
def home(request):
    active, number = _home_params(request)
    page = Paginator(feed_queryset(active, request.user), FEED_PAGE_SIZE).get_page(number)
    featured = None
    if page.number == 1:
        featured = _published().filter(is_featured=True).first()
    return render(request, 'core/home.html', {
        'tabs': HOME_TABS, 'active_tab': active, 'page': page, 'featured': featured,
    })


@login_required
def my_profile(request):
    """The Profile tab in the bottom nav: go to the logged-in poet's own page."""
    return redirect('poet_profile', username=request.user.username)


def coming_soon(request, title='Coming soon'):
    return render(request, 'core/coming_soon.html', {'title': title})


# ---------- poems (Phase 3) ----------

def _save_poem(request, form, poem):
    """Apply the button that was pressed. Only verified emails may publish."""
    wants_publish = request.POST.get('action') == 'publish'
    poem = form.save(commit=False)
    poem.author = request.user
    if wants_publish and request.user.email_verified:
        poem.publish()
        messages.success(request, 'Your poem is published.')
    else:
        if wants_publish:
            messages.warning(request, 'Please verify your email to publish. Your poem was saved as a draft.')
        else:
            messages.success(request, 'Saved as a draft.')
        poem.unpublish()
    poem.save()
    return poem


@login_required
def publish(request):
    form = PoemForm(request.POST or None)
    if request.method == 'POST' and form.is_valid():
        poem = _save_poem(request, form, None)
        return redirect(poem if poem.is_published else 'core:my_poems')
    return render(request, 'core/poem_form.html', {'form': form, 'poem': None})


@login_required
def poem_edit(request, pk):
    # Filtering by author means other people get a 404 and never learn the poem exists.
    poem = get_object_or_404(Poem, pk=pk, author=request.user)
    form = PoemForm(request.POST or None, instance=poem)
    if request.method == 'POST' and form.is_valid():
        poem = _save_poem(request, form, poem)
        return redirect(poem if poem.is_published else 'core:my_poems')
    return render(request, 'core/poem_form.html', {'form': form, 'poem': poem})


@login_required
def poem_delete(request, pk):
    poem = get_object_or_404(Poem, pk=pk, author=request.user)
    if request.method == 'POST':
        poem.delete()
        messages.success(request, 'Poem deleted.')
        return redirect('core:my_poems')
    return render(request, 'core/poem_delete.html', {'poem': poem})


TOP_COMMENTS = 3
COMMENTS_PAGE_SIZE = 20
COMMENTS_PER_MINUTE = 5
COMMENTS_PER_HOUR = 40
REPORTS_PER_HOUR = 10


def _visible_comments(poem):
    return poem.comments.filter(is_hidden=False, user__is_active=True)


def _top_level_comments(poem):
    replies = Prefetch('replies', queryset=Comment.objects.filter(is_hidden=False, user__is_active=True)
                       .select_related('user').order_by('created_at'))
    return (_visible_comments(poem).filter(parent__isnull=True).select_related('user')
            .prefetch_related(replies).order_by('created_at'))


def _visible_poem_or_404(pk, **extra):
    return get_object_or_404(_visible_poems().select_related('author'), pk=pk, **extra)


@cache_public_page(lambda request, pk: f'poem:{pk}')
def poem_detail(request, pk):
    poem = get_object_or_404(Poem.objects.select_related('author'), pk=pk)
    public = poem.is_published and not poem.is_hidden and poem.author.is_active
    if not public and poem.author_id != request.user.pk and not request.user.is_staff:
        raise Http404
    context = {'poem': poem, 'social': public, 'share_url': request.build_absolute_uri(poem.get_absolute_url())}
    if public:
        top = list(_top_level_comments(poem)[:TOP_COMMENTS])
        comment_count = _visible_comments(poem).count()
        shown = len(top) + sum(len(c.replies.all()) for c in top)
        authed = request.user.is_authenticated
        context.update({
            'heart_count': poem.hearts.count(),
            'comment_count': comment_count,
            'top_comments': top,
            'more_comments': comment_count > shown,
            'hearted': authed and poem.hearts.filter(user=request.user).exists(),
            'bookmarked': authed and poem.bookmarks.filter(user=request.user).exists(),
            'comment_form': CommentForm(),
        })
    return render(request, 'core/poem_detail.html', context)


def poem_comments(request, pk):
    poem = _visible_poem_or_404(pk)
    page = Paginator(_top_level_comments(poem), COMMENTS_PAGE_SIZE).get_page(request.GET.get('page'))
    return render(request, 'core/poem_comments.html', {
        'poem': poem, 'page': page, 'comment_count': _visible_comments(poem).count(), 'comment_form': CommentForm(),
    })


def _react(request, pk, model, create):
    poem = _visible_poem_or_404(pk)
    if create:
        model.objects.get_or_create(user=request.user, poem=poem)
    else:
        model.objects.filter(user=request.user, poem=poem).delete()
    return redirect(f'{poem.get_absolute_url()}#reactions')


@login_required
@require_POST
def heart(request, pk):
    return _react(request, pk, Heart, True)


@login_required
@require_POST
def unheart(request, pk):
    return _react(request, pk, Heart, False)


@login_required
@require_POST
def bookmark(request, pk):
    return _react(request, pk, Bookmark, True)


@login_required
@require_POST
def unbookmark(request, pk):
    return _react(request, pk, Bookmark, False)


@login_required
def bookmarks(request):
    saved_at = Bookmark.objects.filter(user=request.user, poem=OuterRef('pk')).values('created_at')[:1]
    poems = (_published().annotate(saved_at=Subquery(saved_at)).filter(saved_at__isnull=False)
             .order_by('-saved_at', '-id'))
    page = Paginator(poems, FEED_PAGE_SIZE).get_page(request.GET.get('page'))
    return render(request, 'core/bookmarks.html', {'page': page})


@login_required
@require_POST
def comment_add(request, pk):
    poem = _visible_poem_or_404(pk)
    back = f'{poem.get_absolute_url()}#comments'
    if not request.user.email_verified:
        messages.warning(request, 'Please verify your email to comment.')
        return redirect(back)
    if (ratelimit.over_limit('comment-min', request.user.pk, COMMENTS_PER_MINUTE, 60)
            or ratelimit.over_limit('comment-hour', request.user.pk, COMMENTS_PER_HOUR, 3600)):
        messages.error(request, 'You are commenting very fast. Please wait a minute and try again.')
        return redirect(back)
    parent = None
    parent_id = request.POST.get('parent', '')
    if parent_id:
        if not parent_id.isdigit():
            raise Http404
        # Replies go under a top-level comment of the same poem (one level only).
        parent = get_object_or_404(Comment, pk=int(parent_id), poem=poem, parent__isnull=True, is_hidden=False)
    form = CommentForm(request.POST)
    if form.is_valid():
        Comment.objects.create(user=request.user, poem=poem, parent=parent, text=form.cleaned_data['text'])
        messages.success(request, 'Comment added.')
    else:
        messages.error(request, ' '.join(e for errs in form.errors.values() for e in errs))
    return redirect(back)


@login_required
@require_POST
def comment_delete(request, pk):
    comment = get_object_or_404(Comment.objects.select_related('poem'), pk=pk)
    # Allowed: the comment's writer, or the author of the poem it is on. Everyone else sees a 404.
    if request.user.pk not in (comment.user_id, comment.poem.author_id):
        raise Http404
    poem = comment.poem
    comment.delete()
    messages.success(request, 'Comment deleted.')
    return redirect(f'{poem.get_absolute_url()}#comments')


@login_required
def my_poems(request):
    poems = request.user.poems.order_by('-updated_at')
    return render(request, 'core/my_poems.html', {
        'drafts': [p for p in poems if not p.is_published],
        'published': [p for p in poems if p.is_published],
    })


def _report(request, target_kwargs, poem, label):
    """Shared report form for a poem or a comment. `target_kwargs` is {'poem': ..} or {'comment': ..}."""
    if Report.objects.filter(reporter=request.user, **target_kwargs).exists():
        messages.info(request, f'You already reported this {label}. A moderator will look at it.')
        return redirect(poem)
    form = ReportForm(request.POST or None)
    if request.method == 'POST' and form.is_valid():
        if ratelimit.over_limit('report', request.user.pk, REPORTS_PER_HOUR, 3600):
            messages.error(request, 'You have sent many reports. Please try again later.')
            return redirect(poem)
        Report.objects.create(reporter=request.user, reason=form.cleaned_data['reason'],
                              note=form.cleaned_data['note'], **target_kwargs)
        messages.success(request, 'Thank you. A moderator will look at your report.')
        return redirect(poem)
    return render(request, 'core/report_form.html', {'form': form, 'label': label, 'poem': poem})


@login_required
def report_poem(request, pk):
    poem = _visible_poem_or_404(pk)
    return _report(request, {'poem': poem}, poem, 'poem')


@login_required
def report_comment(request, pk):
    comment = get_object_or_404(Comment.objects.select_related('poem'), pk=pk, is_hidden=False, user__is_active=True)
    poem = _visible_poem_or_404(comment.poem_id)
    return _report(request, {'comment': comment}, poem, 'comment')


def terms(request):
    return render(request, 'core/terms.html', {'contact_email': settings.CONTACT_EMAIL})


def privacy(request):
    return render(request, 'core/privacy.html', {'contact_email': settings.CONTACT_EMAIL})


def too_many_requests(request):
    return render(request, 'core/rate_limited.html', status=429)


def styleguide(request):
    """Visual check of the shared components. Development only."""
    if not settings.DEBUG:
        raise Http404
    poem = SimpleNamespace(
        title='Tea Before Dawn', tag='quiet', hearts=128, comments=16,
        lines=['The kettle clears its throat.', 'Outside, the street is still', 'folding its dark into corners.'],
        author=SimpleNamespace(name='Poet name', username='poet_name', avatar_url=''),
        when='2h',
    )
    return render(request, 'core/styleguide.html', {
        'poem': poem, 'tabs': HOME_TABS, 'active_tab': 'latest',
    })
