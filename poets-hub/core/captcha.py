"""Cloudflare Turnstile check for signup. Off until both keys are set in the environment.

This is the 'captcha slot': to use another provider, replace enabled() and verify() only.
"""
import json
import logging
import urllib.parse
import urllib.request

from django.conf import settings

logger = logging.getLogger(__name__)
VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'


def enabled():
    return bool(settings.TURNSTILE_SITE_KEY and settings.TURNSTILE_SECRET_KEY)


def verify(token, ip=''):
    """True only if Cloudflare confirms the token. Any error counts as a failure (fail closed)."""
    if not token:
        return False
    data = urllib.parse.urlencode({'secret': settings.TURNSTILE_SECRET_KEY, 'response': token, 'remoteip': ip}).encode()
    try:
        with urllib.request.urlopen(urllib.request.Request(VERIFY_URL, data=data), timeout=5) as response:
            return bool(json.load(response).get('success'))
    except Exception:
        logger.exception('Turnstile verification failed')
        return False
