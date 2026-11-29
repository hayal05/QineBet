"""Tiny fixed-window rate limiter on Django's cache (no extra packages).

The default cache is per-process, so with WEB_CONCURRENCY=2 each limit is effectively up to twice
as loose. That is fine for abuse protection at this scale; it needs no database writes.
"""
from django.core.cache import cache


def client_ip(request):
    """Best guess at the visitor's IP behind Render's proxy.

    Render appends the address it saw to X-Forwarded-For, so the LAST entry is the one we can trust.
    """
    forwarded = request.META.get('HTTP_X_FORWARDED_FOR', '')
    if forwarded:
        return forwarded.split(',')[-1].strip()[:45]
    return request.META.get('REMOTE_ADDR', '')[:45]


def _key(scope, ident):
    return f'rl:{scope}:{ident}'


def current(scope, ident):
    return cache.get(_key(scope, ident), 0)


def hit(scope, ident, window):
    """Count one event in the current window and return how many have happened."""
    key = _key(scope, ident)
    cache.add(key, 0, window)
    try:
        return cache.incr(key)
    except ValueError:  # expired between add and incr
        cache.set(key, 1, window)
        return 1


def over_limit(scope, ident, limit, window):
    """Count one event; True if it is beyond `limit` per `window` seconds."""
    return hit(scope, ident, window) > limit
