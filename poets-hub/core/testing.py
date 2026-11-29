from django.core.cache import cache, caches
from django.test import TestCase as DjangoTestCase


class TestCase(DjangoTestCase):
    """Clears the caches before every test so rate limits and cached pages never leak between tests.

    Done in run() so it works even when a test class defines setUp() without calling super().
    """

    def run(self, result=None):
        cache.clear()
        caches['pages'].clear()
        return super().run(result)
