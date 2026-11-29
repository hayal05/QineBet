"""Tiny fixed-window rate limiter on Django's cache (no extra packages).

The default cache is per-process, so with WEB_CONCURRENCY=2 each limit is effectively up to twice
as loose. That is fine for abuse protection at this scale; it needs no database writes.
"""
from django.conf import settings
from django.core.cache import cache


def client_ip(request):
    """Best guess at the visitor's IP behind Render's proxy.

    Render appends the address it saw to X-Forwarded-For, so the LAST entry is the one we can trust.
    With Cloudflare in front (BEHIND_CLOUDFLARE=1) that last entry is Cloudflare's own address, so we
    use the CF-Connecting-IP header it sets instead. Only switch this on once Cloudflare really is in
    front: otherwise anyone could send that header and dodge the per-IP limits. (Someone who finds the
    plain onrender.com address can still do that; the per-user limits are not affected.)
    """
    if settings.BEHIND_CLOUDFLARE:
        cloudflare_ip = request.META.get('HTTP_CF_CONNECTING_IP', '').strip()
        if cloudflare_ip:
            return cloudflare_ip[:45]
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
