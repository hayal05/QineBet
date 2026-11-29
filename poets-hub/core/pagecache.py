"""Short-lived cache of whole public pages, for logged-out visitors only (Phase 8).

Why it exists: on the free tier every page that skips Python and Postgres saves Neon compute hours
and Render CPU. Most visitors are readers who are not logged in, and they all see the same page.

Safety rules (each one is covered by a test):
- Only GET requests from visitors with NO session cookie and NO pending-messages cookie are served
  from the cache or stored in it. Anyone logged in (or who just saw a message) always gets a fresh page.
- A response is stored only if it is a plain 200 that sets no cookies. 404s, redirects and anything
  with a CSRF/session cookie are never stored.
- The cache key is built from values the view has already validated (tab name, page number, poem id),
  never from the raw query string, so a bot cannot fill the cache with junk URLs.
- Any failure in the cache (disk full, unreadable file) is logged and the page is simply built normally.

Staleness: hearts, bookmarks and follows are NOT cleared (counts may lag up to PAGE_CACHE_SECONDS).
Poems, comments and account changes that affect what the public sees clear everything at once
(see core/signals.py and the moderation actions), so a hidden poem is gone immediately.

The 'pages' cache is a file cache in the system temp folder, so both gunicorn workers share it and a
clear in one worker is seen by the other. It is separate from the default cache, which holds the rate
limits; clearing pages never resets those.
"""
import hashlib
import logging
from functools import wraps

from django.conf import settings
from django.core.cache import caches
from django.http import HttpResponse
from django.utils.cache import patch_vary_headers

logger = logging.getLogger(__name__)


def _store():
    return caches['pages']


def invalidate_pages():
    """Forget every cached page. Cheap, and safe to call as often as needed."""
    try:
        _store().clear()
    except Exception:  # never let the cache break a save or a moderation action
        logger.exception('Could not clear the page cache')


def is_plain_visit(request):
    """True for a logged-out visitor with nothing personal attached to the request."""
    return (request.method == 'GET'
            and settings.SESSION_COOKIE_NAME not in request.COOKIES
            and 'messages' not in request.COOKIES)


def _digest(request, name):
    return 'page:' + hashlib.sha256(f'{request.get_host()}|{name}'.encode()).hexdigest()


def cache_public_page(name_for):
    """Decorator for a view. `name_for(request, *args, **kwargs)` returns a short, validated string
    that identifies the page variant (for example 'home:latest:2')."""
    def decorator(view):
        @wraps(view)
        def wrapper(request, *args, **kwargs):
            seconds = settings.PAGE_CACHE_SECONDS
            if seconds <= 0 or not is_plain_visit(request):
                response = view(request, *args, **kwargs)
                patch_vary_headers(response, ('Cookie',))
                return response

            key = _digest(request, name_for(request, *args, **kwargs))
            try:
                hit = _store().get(key)
            except Exception:
                logger.exception('Page cache read failed')
                hit = None
            if hit is not None:
                content, content_type = hit
                response = HttpResponse(content, content_type=content_type)
                response['X-Page-Cache'] = 'HIT'
            else:
                response = view(request, *args, **kwargs)
                if response.status_code == 200 and not response.cookies and not response.streaming:
                    try:
                        _store().set(key, (response.content, response['Content-Type']), seconds)
                    except Exception:
                        logger.exception('Page cache write failed')
                response['X-Page-Cache'] = 'MISS'
            # Same URL, different page with and without cookies: tell any proxy in between.
            patch_vary_headers(response, ('Cookie',))
            return response
        return wrapper
    return decorator
