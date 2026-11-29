from django.test import Client, override_settings

from core.testing import TestCase
from django.urls import reverse


class CoreTests(TestCase):
    def test_health_ok_and_never_queries_database(self):
        with self.assertNumQueries(0):
            response = self.client.get('/health')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content, b'ok')

    def test_home_loads_for_visitors(self):
        response = self.client.get(reverse('core:home'))
        self.assertContains(response, 'A home for poems')
        self.assertContains(response, 'Join Poets Hub')

    def test_home_tab_defaults_and_ignores_unknown(self):
        response = self.client.get(reverse('core:home') + '?tab=nonsense')
        self.assertEqual(response.context['active_tab'], 'for-you')
        response = self.client.get(reverse('core:home') + '?tab=latest')
        self.assertEqual(response.context['active_tab'], 'latest')

    def test_placeholder_pages_load(self):
        for name in ['explore']:
            self.assertEqual(self.client.get(reverse(f'core:{name}')).status_code, 200)

    def test_styleguide_hidden_in_production(self):
        self.assertEqual(self.client.get(reverse('core:styleguide')).status_code, 404)

    @override_settings(DEBUG=True)
    def test_styleguide_available_in_development(self):
        self.assertEqual(self.client.get(reverse('core:styleguide')).status_code, 200)

    def test_security_headers_basic(self):
        response = self.client.get(reverse('core:home'))
        self.assertEqual(response.headers['X-Frame-Options'], 'DENY')


from django.contrib.auth import get_user_model

from .models import Bookmark, Comment, Follow, Heart, Poem, Report

User = get_user_model()
PW = 'Sunrise-Poem-2026!'


def make_user(name, verified=True):
    return User.objects.create_user(username=name, email=f'{name}@example.com', password=PW, email_verified=verified)


class PoemTests(TestCase):
    def setUp(self):
        self.ann = make_user('ann')
        self.bob = make_user('bob')

    def login(self, user):
        self.client.login(username=user.username, password=PW)

    def make_poem(self, author=None, status=Poem.PUBLISHED, text='one\ntwo', title='Title'):
        poem = Poem(author=author or self.ann, title=title, text=text)
        poem.publish() if status == Poem.PUBLISHED else poem.unpublish()
        poem.save()
        return poem

    # --- writing ---
    def test_publish_requires_login(self):
        response = self.client.get(reverse('core:publish'))
        self.assertEqual(response.status_code, 302)
        self.assertIn('/accounts/login', response['Location'])
        response = self.client.post(reverse('core:publish'), {'title': 'x', 'text': 'y', 'action': 'publish'})
        self.assertEqual(response.status_code, 302)
        self.assertEqual(Poem.objects.count(), 0)

    def test_publish_keeps_line_breaks_and_spaces(self):
        self.login(self.ann)
        text = '  indented first line\r\n\r\nsecond   stanza\r\n        far right'
        response = self.client.post(reverse('core:publish'), {'title': 'Spacing', 'text': text, 'action': 'publish'})
        poem = Poem.objects.get()
        self.assertRedirects(response, poem.get_absolute_url())
        self.assertEqual(poem.text, '  indented first line\n\nsecond   stanza\n        far right')
        self.assertTrue(poem.is_published)
        self.assertIsNotNone(poem.published_at)
        page = self.client.get(poem.get_absolute_url())
        self.assertContains(page, '<div class="poem-text" id="poem-text">  indented first line\n\nsecond   stanza\n        far right</div>', html=False)

    def test_save_as_draft(self):
        self.login(self.ann)
        self.client.post(reverse('core:publish'), {'title': 'Wip', 'text': 'a', 'action': 'draft'})
        poem = Poem.objects.get()
        self.assertFalse(poem.is_published)
        self.assertIsNone(poem.published_at)

    def test_unverified_email_cannot_publish(self):
        carl = make_user('carl', verified=False)
        self.login(carl)
        self.client.post(reverse('core:publish'), {'title': 'T', 'text': 'a', 'action': 'publish'})
        self.assertFalse(Poem.objects.get().is_published)

    def test_blank_text_and_bad_tag_rejected(self):
        self.login(self.ann)
        for data in [{'title': 'T', 'text': '   \n  '}, {'title': 'T', 'text': 'a', 'tag': 'two words'}, {'title': '', 'text': 'a'}]:
            response = self.client.post(reverse('core:publish'), {**data, 'action': 'publish'})
            self.assertEqual(response.status_code, 200, data)
        self.assertEqual(Poem.objects.count(), 0)

    def test_tag_is_normalised(self):
        self.login(self.ann)
        self.client.post(reverse('core:publish'), {'title': 'T', 'text': 'a', 'tag': '#Love', 'action': 'publish'})
        self.assertEqual(Poem.objects.get().tag, 'love')

    def test_text_length_limit(self):
        self.login(self.ann)
        response = self.client.post(reverse('core:publish'), {'title': 'T', 'text': 'a' * 10001, 'action': 'publish'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(Poem.objects.count(), 0)

    # --- viewing ---
    def test_published_poem_is_public(self):
        poem = self.make_poem(title='Hello')
        response = self.client.get(poem.get_absolute_url())
        self.assertContains(response, 'Hello')
        self.assertContains(response, '@ann')
        self.assertContains(response, '1 min read')

    def test_draft_visible_only_to_author(self):
        poem = self.make_poem(status=Poem.DRAFT)
        self.assertEqual(self.client.get(poem.get_absolute_url()).status_code, 404)
        self.login(self.bob)
        self.assertEqual(self.client.get(poem.get_absolute_url()).status_code, 404)
        self.login(self.ann)
        self.assertEqual(self.client.get(poem.get_absolute_url()).status_code, 200)

    def test_poem_text_is_escaped(self):
        poem = self.make_poem(text='<script>alert(1)</script>')
        self.assertNotContains(self.client.get(poem.get_absolute_url()), '<script>alert(1)</script>')

    def test_read_time(self):
        self.assertEqual(Poem(text='word ' * 10).read_minutes, 1)
        self.assertEqual(Poem(text='word ' * 450).read_minutes, 3)

    # --- permissions ---
    def test_edit_own_poem(self):
        poem = self.make_poem()
        self.login(self.ann)
        self.client.post(reverse('core:poem_edit', args=[poem.pk]), {'title': 'New', 'text': 'changed', 'action': 'publish'})
        poem.refresh_from_db()
        self.assertEqual((poem.title, poem.text), ('New', 'changed'))

    def test_move_to_drafts_keeps_first_publish_date(self):
        poem = self.make_poem()
        first = poem.published_at
        self.login(self.ann)
        self.client.post(reverse('core:poem_edit', args=[poem.pk]), {'title': 'T', 'text': 'a', 'action': 'draft'})
        poem.refresh_from_db()
        self.assertFalse(poem.is_published)
        self.client.post(reverse('core:poem_edit', args=[poem.pk]), {'title': 'T', 'text': 'a', 'action': 'publish'})
        poem.refresh_from_db()
        self.assertEqual(poem.published_at, first)

    def test_cannot_edit_or_delete_someone_elses_poem(self):
        poem = self.make_poem()
        self.login(self.bob)
        edit = reverse('core:poem_edit', args=[poem.pk])
        delete = reverse('core:poem_delete', args=[poem.pk])
        self.assertEqual(self.client.get(edit).status_code, 404)
        self.assertEqual(self.client.post(edit, {'title': 'Hacked', 'text': 'x', 'action': 'publish'}).status_code, 404)
        self.assertEqual(self.client.get(delete).status_code, 404)
        self.assertEqual(self.client.post(delete).status_code, 404)
        poem.refresh_from_db()
        self.assertEqual(poem.title, 'Title')

    def test_anonymous_cannot_edit_or_delete(self):
        poem = self.make_poem()
        for name in ['core:poem_edit', 'core:poem_delete']:
            url = reverse(name, args=[poem.pk])
            self.assertEqual(self.client.get(url).status_code, 302)
            self.assertEqual(self.client.post(url).status_code, 302)
        self.assertTrue(Poem.objects.filter(pk=poem.pk).exists())

    def test_delete_needs_post_and_removes_poem(self):
        poem = self.make_poem()
        self.login(self.ann)
        url = reverse('core:poem_delete', args=[poem.pk])
        self.assertEqual(self.client.get(url).status_code, 200)
        self.assertTrue(Poem.objects.filter(pk=poem.pk).exists())
        self.assertRedirects(self.client.post(url), reverse('core:my_poems'))
        self.assertFalse(Poem.objects.filter(pk=poem.pk).exists())

    def test_my_poems_lists_only_own(self):
        self.make_poem(title='Mine')
        self.make_poem(author=self.bob, title='Theirs')
        self.login(self.ann)
        page = self.client.get(reverse('core:my_poems'))
        self.assertContains(page, 'Mine')
        self.assertNotContains(page, 'Theirs')

    def test_viewing_a_poem_never_writes_to_database(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        poem = self.make_poem()
        with CaptureQueriesContext(connection) as ctx:
            self.client.get(poem.get_absolute_url())
        writes = [q['sql'] for q in ctx.captured_queries if q['sql'].split()[0].upper() in ('INSERT', 'UPDATE', 'DELETE')]
        self.assertEqual(writes, [])


class FollowTests(TestCase):
    def setUp(self):
        self.ann = make_user('ann')
        self.bob = make_user('bob')

    def login(self, user):
        self.client.login(username=user.username, password=PW)

    def test_follow_requires_login(self):
        response = self.client.post(reverse('follow', args=['bob']))
        self.assertEqual(response.status_code, 302)
        self.assertIn('/accounts/login', response['Location'])
        self.assertEqual(Follow.objects.count(), 0)

    def test_follow_and_unfollow(self):
        self.login(self.ann)
        self.assertRedirects(self.client.post(reverse('follow', args=['bob'])), reverse('poet_profile', args=['bob']))
        self.assertTrue(Follow.objects.filter(follower=self.ann, followed=self.bob).exists())
        self.client.post(reverse('unfollow', args=['bob']))
        self.assertEqual(Follow.objects.count(), 0)

    def test_follow_twice_makes_one_row(self):
        self.login(self.ann)
        self.client.post(reverse('follow', args=['bob']))
        self.client.post(reverse('follow', args=['bob']))
        self.assertEqual(Follow.objects.count(), 1)

    def test_cannot_follow_self(self):
        self.login(self.ann)
        self.client.post(reverse('follow', args=['ann']))
        self.assertEqual(Follow.objects.count(), 0)

    def test_follow_needs_post_and_known_user(self):
        self.login(self.ann)
        self.assertEqual(self.client.get(reverse('follow', args=['bob'])).status_code, 405)
        self.assertEqual(self.client.post(reverse('follow', args=['nobody'])).status_code, 404)

    def test_unfollow_only_removes_own_follow(self):
        Follow.objects.create(follower=self.bob, followed=self.ann)
        self.login(self.ann)
        self.client.post(reverse('unfollow', args=['bob']))
        self.assertEqual(Follow.objects.count(), 1)

    def test_profile_counts_and_button(self):
        Follow.objects.create(follower=self.ann, followed=self.bob)
        self.login(self.ann)
        page = self.client.get(reverse('poet_profile', args=['bob']))
        self.assertEqual(page.context['follower_count'], 1)
        self.assertTrue(page.context['is_following'])
        self.assertContains(page, reverse('unfollow', args=['bob']))
        own = self.client.get(reverse('poet_profile', args=['ann']))
        self.assertEqual(own.context['following_count'], 1)
        self.assertNotContains(own, reverse('follow', args=['ann']))


class FeedTests(TestCase):
    def setUp(self):
        self.ann = make_user('ann')
        self.bob = make_user('bob')
        self.cy = make_user('cy')

    def poem(self, author, title, published=True, **kw):
        p = Poem(author=author, title=title, text='x', **kw)
        p.publish() if published else p.unpublish()
        p.save()
        return p

    def titles(self, tab, **params):
        response = self.client.get(reverse('core:home'), {'tab': tab, **params})
        return [p.title for p in response.context['page']]

    def test_latest_newest_first_and_no_drafts(self):
        self.poem(self.bob, 'old')
        self.poem(self.bob, 'draft', published=False)
        self.poem(self.cy, 'new')
        self.assertEqual(self.titles('latest'), ['new', 'old'])

    def test_following_only_followed_poets(self):
        self.poem(self.bob, 'from bob')
        self.poem(self.cy, 'from cy')
        Follow.objects.create(follower=self.ann, followed=self.bob)
        self.client.login(username='ann', password=PW)
        self.assertEqual(self.titles('following'), ['from bob'])

    def test_following_for_visitor_asks_to_log_in(self):
        self.poem(self.bob, 'from bob')
        response = self.client.get(reverse('core:home'), {'tab': 'following'})
        self.assertEqual(list(response.context['page']), [])
        self.assertContains(response, 'Log in to see who you follow')

    def test_for_you_puts_followed_first(self):
        self.poem(self.bob, 'followed old')
        self.poem(self.cy, 'other new')
        Follow.objects.create(follower=self.ann, followed=self.bob)
        self.client.login(username='ann', password=PW)
        self.assertEqual(self.titles('for-you'), ['followed old', 'other new'])

    def test_for_you_for_visitor_is_latest(self):
        self.poem(self.bob, 'a')
        self.poem(self.cy, 'b')
        self.assertEqual(self.titles('for-you'), ['b', 'a'])

    def test_trending_is_empty_without_recent_hearts(self):
        self.poem(self.bob, 'a')
        self.assertEqual(self.titles('trending'), [])

    def test_pagination(self):
        for i in range(12):
            self.poem(self.bob, f'p{i}')
        self.assertEqual(len(self.titles('latest')), 10)
        self.assertEqual(len(self.titles('latest', page=2)), 2)
        self.assertEqual(len(self.titles('latest', page='junk')), 10)
        self.assertEqual(len(self.titles('latest', page=99)), 2)
        self.assertContains(self.client.get(reverse('core:home'), {'tab': 'latest'}), 'page=2')

    def test_only_one_featured_poem(self):
        a = self.poem(self.bob, 'A', is_featured=True)
        b = self.poem(self.cy, 'B', is_featured=True)
        a.refresh_from_db()
        self.assertFalse(a.is_featured)
        self.assertTrue(b.is_featured)
        self.assertEqual(self.client.get(reverse('core:home')).context['featured'], b)

    def test_unpublished_featured_poem_not_shown(self):
        self.poem(self.bob, 'hidden', published=False, is_featured=True)
        self.assertIsNone(self.client.get(reverse('core:home')).context['featured'])

    def test_featured_only_on_first_page(self):
        self.poem(self.bob, 'F', is_featured=True)
        for i in range(11):
            self.poem(self.cy, f'p{i}')
        self.assertIsNone(self.client.get(reverse('core:home'), {'tab': 'latest', 'page': 2}).context['featured'])

    def test_feed_query_count_is_flat(self):
        for i in range(10):
            self.poem(self.bob, f'p{i}')
        with self.assertNumQueries(3):  # count, page, featured
            self.client.get(reverse('core:home'), {'tab': 'latest'})


class ReactionTests(TestCase):
    def setUp(self):
        self.ann = make_user('ann')
        self.bob = make_user('bob')
        self.poem = Poem(author=self.bob, title='P', text='x')
        self.poem.publish()
        self.poem.save()
        self.draft = Poem.objects.create(author=self.bob, title='D', text='x')

    def login(self, user):
        self.client.login(username=user.username, password=PW)

    def post(self, name, poem=None):
        return self.client.post(reverse(f'core:{name}', args=[(poem or self.poem).pk]))

    def test_reactions_need_login(self):
        for name in ['heart', 'unheart', 'bookmark', 'unbookmark']:
            self.assertEqual(self.post(name).status_code, 302)
        self.assertEqual(Heart.objects.count() + Bookmark.objects.count(), 0)

    def test_heart_unheart_and_one_per_user(self):
        self.login(self.ann)
        self.post('heart')
        self.post('heart')
        self.assertEqual(Heart.objects.filter(poem=self.poem).count(), 1)
        self.post('unheart')
        self.assertEqual(Heart.objects.count(), 0)

    def test_bookmark_and_unbookmark(self):
        self.login(self.ann)
        self.post('bookmark')
        self.post('bookmark')
        self.assertEqual(Bookmark.objects.count(), 1)
        self.post('unbookmark')
        self.assertEqual(Bookmark.objects.count(), 0)

    def test_reactions_post_only_and_published_only(self):
        self.login(self.ann)
        self.assertEqual(self.client.get(reverse('core:heart', args=[self.poem.pk])).status_code, 405)
        self.assertEqual(self.post('heart', self.draft).status_code, 404)
        self.assertEqual(self.post('bookmark', self.draft).status_code, 404)

    def test_unheart_only_removes_own_heart(self):
        Heart.objects.create(user=self.bob, poem=self.poem)
        self.login(self.ann)
        self.post('unheart')
        self.assertEqual(Heart.objects.count(), 1)

    def test_poem_page_shows_counts_and_state(self):
        Heart.objects.create(user=self.bob, poem=self.poem)
        self.login(self.ann)
        page = self.client.get(self.poem.get_absolute_url())
        self.assertEqual(page.context['heart_count'], 1)
        self.assertFalse(page.context['hearted'])
        self.post('heart')
        self.assertTrue(self.client.get(self.poem.get_absolute_url()).context['hearted'])

    def test_bookmarks_page_lists_own_newest_first(self):
        other = Poem(author=self.bob, title='Second', text='y')
        other.publish()
        other.save()
        self.login(self.ann)
        self.post('bookmark')
        self.post('bookmark', other)
        Bookmark.objects.create(user=self.bob, poem=self.poem)  # someone else's bookmark
        page = self.client.get(reverse('core:bookmarks'))
        self.assertEqual([p.title for p in page.context['page']], ['Second', 'P'])

    def test_bookmarks_requires_login(self):
        self.assertEqual(self.client.get(reverse('core:bookmarks')).status_code, 302)

    def test_trending_ranks_by_recent_hearts_only(self):
        from datetime import timedelta
        from django.utils import timezone
        old = Poem(author=self.bob, title='Old favourite', text='x')
        old.publish()
        old.save()
        cy = make_user('cy')
        for u in (self.ann, self.bob, cy):
            h = Heart.objects.create(user=u, poem=old)
            Heart.objects.filter(pk=h.pk).update(created_at=timezone.now() - timedelta(days=10))
        Heart.objects.create(user=self.ann, poem=self.poem)
        response = self.client.get(reverse('core:home'), {'tab': 'trending'})
        self.assertEqual([p.title for p in response.context['page']], ['P'])

    def test_for_you_prefers_popular_after_followed(self):
        hot = Poem(author=self.bob, title='Hot', text='x')
        hot.publish()
        hot.save()
        cy = make_user('cy')
        Heart.objects.create(user=cy, poem=hot)
        newer = Poem(author=self.bob, title='Newer but quiet', text='x')
        newer.publish()
        newer.save()
        response = self.client.get(reverse('core:home'), {'tab': 'for-you'})
        self.assertEqual([p.title for p in response.context['page']][0], 'Hot')


class CommentTests(TestCase):
    def setUp(self):
        self.ann = make_user('ann')
        self.bob = make_user('bob')   # poem author
        self.cy = make_user('cy')
        self.poem = Poem(author=self.bob, title='P', text='x')
        self.poem.publish()
        self.poem.save()

    def login(self, user):
        self.client.login(username=user.username, password=PW)

    def add(self, text='Lovely', parent=None, poem=None):
        data = {'text': text}
        if parent is not None:
            data['parent'] = parent
        return self.client.post(reverse('core:comment_add', args=[(poem or self.poem).pk]), data)

    def test_comment_requires_login(self):
        self.assertEqual(self.add().status_code, 302)
        self.assertEqual(Comment.objects.count(), 0)

    def test_comment_requires_verified_email(self):
        make_user('dan', verified=False)
        self.client.login(username='dan', password=PW)
        self.add()
        self.assertEqual(Comment.objects.count(), 0)

    def test_add_comment_and_reply(self):
        self.login(self.ann)
        self.add('Top')
        top = Comment.objects.get()
        self.add('Reply', parent=top.pk)
        reply = Comment.objects.get(parent=top)
        self.assertEqual((reply.poem, reply.user), (self.poem, self.ann))

    def test_only_one_level_of_replies(self):
        self.login(self.ann)
        self.add('Top')
        top = Comment.objects.get()
        self.add('Reply', parent=top.pk)
        reply = Comment.objects.get(parent=top)
        self.assertEqual(self.add('Nested', parent=reply.pk).status_code, 404)
        self.assertEqual(Comment.objects.count(), 2)

    def test_reply_must_belong_to_same_poem_and_be_a_number(self):
        other = Poem(author=self.bob, title='Other', text='x')
        other.publish()
        other.save()
        self.login(self.ann)
        self.add('Top', poem=other)
        foreign = Comment.objects.get()
        self.assertEqual(self.add('x', parent=foreign.pk).status_code, 404)
        self.assertEqual(self.add('x', parent='abc').status_code, 404)

    def test_blank_and_too_long_comments_rejected(self):
        self.login(self.ann)
        self.add('   ')
        self.add('a' * 1001)
        self.assertEqual(Comment.objects.count(), 0)

    def test_cannot_comment_on_draft(self):
        draft = Poem.objects.create(author=self.bob, title='D', text='x')
        self.login(self.ann)
        self.assertEqual(self.add(poem=draft).status_code, 404)

    def test_comment_text_is_escaped(self):
        Comment.objects.create(user=self.ann, poem=self.poem, text='<script>alert(1)</script>')
        self.assertNotContains(self.client.get(self.poem.get_absolute_url()), '<script>alert(1)</script>')

    def test_delete_own_comment(self):
        c = Comment.objects.create(user=self.ann, poem=self.poem, text='mine')
        self.login(self.ann)
        self.client.post(reverse('core:comment_delete', args=[c.pk]))
        self.assertEqual(Comment.objects.count(), 0)

    def test_poem_author_can_remove_comment_on_their_poem(self):
        c = Comment.objects.create(user=self.ann, poem=self.poem, text='rude')
        self.login(self.bob)
        self.client.post(reverse('core:comment_delete', args=[c.pk]))
        self.assertEqual(Comment.objects.count(), 0)

    def test_others_cannot_delete_comment(self):
        c = Comment.objects.create(user=self.ann, poem=self.poem, text='mine')
        self.login(self.cy)
        self.assertEqual(self.client.post(reverse('core:comment_delete', args=[c.pk])).status_code, 404)
        self.assertEqual(Comment.objects.count(), 1)

    def test_comment_author_is_not_poem_author_elsewhere(self):
        # Ann commenting on Bob's poem cannot remove comments on Cy's poem.
        cy_poem = Poem(author=self.cy, title='C', text='x')
        cy_poem.publish()
        cy_poem.save()
        c = Comment.objects.create(user=self.cy, poem=cy_poem, text='hi')
        self.login(self.ann)
        self.assertEqual(self.client.post(reverse('core:comment_delete', args=[c.pk])).status_code, 404)

    def test_anonymous_cannot_delete_and_delete_needs_post(self):
        c = Comment.objects.create(user=self.ann, poem=self.poem, text='mine')
        url = reverse('core:comment_delete', args=[c.pk])
        self.assertEqual(self.client.post(url).status_code, 302)
        self.login(self.ann)
        self.assertEqual(self.client.get(url).status_code, 405)
        self.assertEqual(Comment.objects.count(), 1)

    def test_deleting_top_comment_removes_replies(self):
        top = Comment.objects.create(user=self.ann, poem=self.poem, text='top')
        Comment.objects.create(user=self.cy, poem=self.poem, parent=top, text='reply')
        self.login(self.ann)
        self.client.post(reverse('core:comment_delete', args=[top.pk]))
        self.assertEqual(Comment.objects.count(), 0)

    def test_poem_page_shows_first_few_and_view_all(self):
        for i in range(5):
            Comment.objects.create(user=self.ann, poem=self.poem, text=f'c{i}')
        page = self.client.get(self.poem.get_absolute_url())
        self.assertEqual(len(page.context['top_comments']), 3)
        self.assertTrue(page.context['more_comments'])
        self.assertContains(page, 'View all 5 comments')
        full = self.client.get(reverse('core:poem_comments', args=[self.poem.pk]))
        self.assertEqual(len(full.context['page']), 5)

    def test_no_view_all_when_everything_is_shown(self):
        Comment.objects.create(user=self.ann, poem=self.poem, text='only')
        page = self.client.get(self.poem.get_absolute_url())
        self.assertFalse(page.context['more_comments'])
        self.assertNotContains(page, 'View all')

    def test_comment_count_includes_replies(self):
        top = Comment.objects.create(user=self.ann, poem=self.poem, text='top')
        Comment.objects.create(user=self.cy, poem=self.poem, parent=top, text='reply')
        self.assertEqual(self.client.get(self.poem.get_absolute_url()).context['comment_count'], 2)


class ReportTests(TestCase):
    def setUp(self):
        self.ann = make_user('ann')
        self.bob = make_user('bob')
        self.poem = Poem(author=self.bob, title='P', text='x')
        self.poem.publish()
        self.poem.save()
        self.comment = Comment.objects.create(user=self.bob, poem=self.poem, text='hello')

    def login(self, user):
        self.client.login(username=user.username, password=PW)

    def test_report_requires_login(self):
        for url in [reverse('core:report_poem', args=[self.poem.pk]), reverse('core:report_comment', args=[self.comment.pk])]:
            self.assertEqual(self.client.get(url).status_code, 302)
            self.assertEqual(self.client.post(url, {'reason': 'spam'}).status_code, 302)
        self.assertEqual(Report.objects.count(), 0)

    def test_report_poem(self):
        self.login(self.ann)
        url = reverse('core:report_poem', args=[self.poem.pk])
        self.assertEqual(self.client.get(url).status_code, 200)
        response = self.client.post(url, {'reason': 'spam', 'note': '  buy   now  '})
        self.assertRedirects(response, self.poem.get_absolute_url())
        report = Report.objects.get()
        self.assertEqual((report.reporter, report.poem, report.reason, report.note, report.status),
                         (self.ann, self.poem, 'spam', 'buy now', 'open'))

    def test_report_comment(self):
        self.login(self.ann)
        self.client.post(reverse('core:report_comment', args=[self.comment.pk]), {'reason': 'abuse'})
        self.assertEqual(Report.objects.get().comment, self.comment)

    def test_same_user_cannot_report_twice(self):
        self.login(self.ann)
        url = reverse('core:report_poem', args=[self.poem.pk])
        self.client.post(url, {'reason': 'spam'})
        self.client.post(url, {'reason': 'abuse'})
        self.assertEqual(Report.objects.count(), 1)

    def test_bad_reason_rejected(self):
        self.login(self.ann)
        response = self.client.post(reverse('core:report_poem', args=[self.poem.pk]), {'reason': 'nonsense'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(Report.objects.count(), 0)

    def test_cannot_report_draft_or_hidden(self):
        draft = Poem.objects.create(author=self.bob, title='D', text='x')
        self.login(self.ann)
        self.assertEqual(self.client.post(reverse('core:report_poem', args=[draft.pk]), {'reason': 'spam'}).status_code, 404)
        self.poem.is_hidden = True
        self.poem.save()
        self.assertEqual(self.client.post(reverse('core:report_poem', args=[self.poem.pk]), {'reason': 'spam'}).status_code, 404)

    def test_report_rate_limit(self):
        self.login(self.ann)
        for i in range(12):
            poem = Poem(author=self.bob, title=f'P{i}', text='x')
            poem.publish()
            poem.save()
            self.client.post(reverse('core:report_poem', args=[poem.pk]), {'reason': 'spam'})
        self.assertEqual(Report.objects.count(), 10)

    def test_report_and_delete_links_on_poem_page(self):
        self.login(self.ann)
        self.assertContains(self.client.get(self.poem.get_absolute_url()), reverse('core:report_poem', args=[self.poem.pk]))
        self.login(self.bob)
        self.assertNotContains(self.client.get(self.poem.get_absolute_url()), reverse('core:report_poem', args=[self.poem.pk]))


class ModerationTests(TestCase):
    def setUp(self):
        self.ann = make_user('ann')
        self.bob = make_user('bob')
        self.poem = Poem(author=self.bob, title='Findable', text='x')
        self.poem.publish()
        self.poem.save()

    def feed_titles(self, tab='latest'):
        return [p.title for p in self.client.get(reverse('core:home'), {'tab': tab}).context['page']]

    def test_hidden_poem_disappears_everywhere_public(self):
        Bookmark.objects.create(user=self.ann, poem=self.poem)
        self.poem.is_hidden = True
        self.poem.save()
        self.assertEqual(self.feed_titles(), [])
        self.assertEqual(self.client.get(self.poem.get_absolute_url()).status_code, 404)
        self.assertNotContains(self.client.get(reverse('poet_profile', args=['bob'])), 'Findable')
        self.client.login(username='ann', password=PW)
        self.assertEqual(list(self.client.get(reverse('core:bookmarks')).context['page']), [])
        self.assertEqual(self.client.post(reverse('core:heart', args=[self.poem.pk])).status_code, 404)
        self.assertEqual(self.client.post(reverse('core:comment_add', args=[self.poem.pk]), {'text': 'hi'}).status_code, 404)

    def test_hidden_poem_still_visible_to_author_and_staff_with_notice(self):
        self.poem.is_hidden = True
        self.poem.save()
        self.client.login(username='bob', password=PW)
        page = self.client.get(self.poem.get_absolute_url())
        self.assertContains(page, 'hidden by moderators')
        self.assertNotContains(page, 'Add a comment')
        staff = User.objects.create_user(username='mod', email='mod@example.com', password=PW, is_staff=True)
        self.client.login(username='mod', password=PW)
        self.assertEqual(self.client.get(self.poem.get_absolute_url()).status_code, 200)

    def test_hidden_featured_poem_not_shown(self):
        self.poem.is_featured = True
        self.poem.is_hidden = True
        self.poem.save()
        self.assertIsNone(self.client.get(reverse('core:home')).context['featured'])

    def test_suspended_author_content_disappears_and_login_fails(self):
        self.bob.is_active = False
        self.bob.save()
        self.assertEqual(self.feed_titles(), [])
        self.assertEqual(self.client.get(self.poem.get_absolute_url()).status_code, 404)
        self.assertFalse(self.client.login(username='bob', password=PW))

    def test_suspended_user_is_logged_out(self):
        self.client.login(username='bob', password=PW)
        self.assertEqual(self.client.get(reverse('core:my_poems')).status_code, 200)
        self.bob.is_active = False
        self.bob.save()
        self.assertEqual(self.client.get(reverse('core:my_poems')).status_code, 302)

    def test_hidden_comment_and_its_replies_disappear_and_are_not_counted(self):
        top = Comment.objects.create(user=self.ann, poem=self.poem, text='rude top')
        Comment.objects.create(user=self.bob, poem=self.poem, parent=top, text='reply')
        keep = Comment.objects.create(user=self.ann, poem=self.poem, text='fine')
        top.is_hidden = True
        top.save()
        page = self.client.get(self.poem.get_absolute_url())
        self.assertNotContains(page, 'rude top')
        self.assertNotContains(page, 'reply')
        self.assertEqual(page.context['comment_count'], 1)
        self.assertEqual([c.pk for c in page.context['top_comments']], [keep.pk])

    def test_comments_by_suspended_user_hidden(self):
        Comment.objects.create(user=self.ann, poem=self.poem, text='from ann')
        self.ann.is_active = False
        self.ann.save()
        self.assertNotContains(self.client.get(self.poem.get_absolute_url()), 'from ann')

    def test_feed_counts_ignore_hidden_comments(self):
        Comment.objects.create(user=self.ann, poem=self.poem, text='ok')
        Comment.objects.create(user=self.ann, poem=self.poem, text='bad', is_hidden=True)
        poem = self.client.get(reverse('core:home'), {'tab': 'latest'}).context['page'][0]
        self.assertEqual(poem.comment_count, 1)

    def test_admin_actions_hide_content_and_suspend_author(self):
        from django.contrib import admin
        from django.test import RequestFactory
        from .admin import ReportAdmin
        comment = Comment.objects.create(user=self.ann, poem=self.poem, text='spam')
        r1 = Report.objects.create(reporter=self.bob, comment=comment, reason='spam')
        mod = ReportAdmin(Report, admin.site)
        request = RequestFactory().post('/')
        request._messages = type('M', (), {'add': lambda *a, **k: None})()
        mod.hide_and_suspend_author(request, Report.objects.filter(pk=r1.pk))
        comment.refresh_from_db()
        self.ann.refresh_from_db()
        r1.refresh_from_db()
        self.assertTrue(comment.is_hidden)
        self.assertFalse(self.ann.is_active)
        self.assertEqual(r1.status, Report.RESOLVED)

    def test_admin_hide_action_does_not_suspend_superuser(self):
        from django.contrib import admin
        from django.test import RequestFactory
        from .admin import ReportAdmin
        boss = User.objects.create_superuser(username='boss', email='boss@example.com', password=PW)
        poem = Poem(author=boss, title='B', text='x')
        poem.publish()
        poem.save()
        report = Report.objects.create(reporter=self.ann, poem=poem, reason='other')
        request = RequestFactory().post('/')
        request._messages = type('M', (), {'add': lambda *a, **k: None})()
        ReportAdmin(Report, admin.site).hide_and_suspend_author(request, Report.objects.filter(pk=report.pk))
        boss.refresh_from_db()
        self.assertTrue(boss.is_active)


class SafetyLimitTests(TestCase):
    def test_comment_rate_limit(self):
        ann, bob = make_user('ann'), make_user('bob')
        poem = Poem(author=bob, title='P', text='x')
        poem.publish()
        poem.save()
        self.client.login(username='ann', password=PW)
        for i in range(8):
            self.client.post(reverse('core:comment_add', args=[poem.pk]), {'text': f'c{i}'})
        self.assertEqual(Comment.objects.count(), 5)

    def test_terms_and_privacy_public(self):
        for name in ['terms', 'privacy']:
            response = self.client.get(reverse(f'core:{name}'))
            self.assertEqual(response.status_code, 200)
            self.assertContains(response, 'contact@example.com')
        self.assertContains(self.client.get(reverse('core:home')), reverse('core:terms'))

    def test_ratelimit_helper_and_ip(self):
        from django.test import RequestFactory
        from . import ratelimit
        self.assertFalse(ratelimit.over_limit('t', 'x', 2, 60))
        self.assertFalse(ratelimit.over_limit('t', 'x', 2, 60))
        self.assertTrue(ratelimit.over_limit('t', 'x', 2, 60))
        request = RequestFactory().get('/', HTTP_X_FORWARDED_FOR='6.6.6.6, 1.2.3.4')
        self.assertEqual(ratelimit.client_ip(request), '1.2.3.4')  # last entry, the one Render added


# ---------- Phase 8: speed ----------

@override_settings(PAGE_CACHE_SECONDS=60)
class PageCacheTests(TestCase):
    """Logged-out visitors get cached copies of Home and poem pages; everyone else never does."""

    def setUp(self):
        self.bob = make_user('bob')
        self.poem = Poem(author=self.bob, title='Cached Poem', text='line one\nline two')
        self.poem.publish()
        self.poem.save()
        self.home = reverse('core:home')
        self.url = self.poem.get_absolute_url()

    def status(self, response):
        return response.headers.get('X-Page-Cache')

    def test_second_home_visit_comes_from_cache_with_no_queries(self):
        first = self.client.get(self.home)
        self.assertEqual(self.status(first), 'MISS')
        with self.assertNumQueries(0):
            second = self.client.get(self.home)
        self.assertEqual(self.status(second), 'HIT')
        self.assertEqual(second.content, first.content)

    def test_second_poem_visit_comes_from_cache_with_no_queries(self):
        self.assertEqual(self.status(self.client.get(self.url)), 'MISS')
        with self.assertNumQueries(0):
            second = self.client.get(self.url)
        self.assertEqual(self.status(second), 'HIT')
        self.assertContains(second, 'Cached Poem')
        self.assertContains(second, 'line one\nline two')  # exact line breaks survive the cache

    def test_cache_key_uses_cleaned_values_not_the_raw_query_string(self):
        self.client.get(self.home)
        self.assertEqual(self.status(self.client.get(self.home + '?tab=nonsense&x=1')), 'HIT')
        self.assertEqual(self.status(self.client.get(self.home + '?page=abc')), 'HIT')
        self.assertEqual(self.status(self.client.get(self.home + '?page=%C2%B2')), 'HIT')
        self.assertEqual(self.status(self.client.get(self.home + '?tab=latest')), 'MISS')
        self.assertEqual(self.status(self.client.get(self.home + '?tab=latest')), 'HIT')

    def test_logged_in_visitors_neither_read_nor_fill_the_cache(self):
        self.client.get(self.home)  # a logged-out visitor fills the cache first
        self.client.login(username='bob', password=PW)
        response = self.client.get(self.home)
        self.assertIsNone(self.status(response))
        self.assertContains(response, 'Log out')
        self.assertNotContains(response, 'Join Poets Hub')
        anonymous = Client().get(self.home)  # and nothing personal leaked into the shared copy
        self.assertEqual(self.status(anonymous), 'HIT')
        self.assertNotContains(anonymous, 'Log out')
        self.assertContains(anonymous, 'Join Poets Hub')

    def test_pending_messages_cookie_skips_the_cache(self):
        self.client.get(self.home)
        self.client.cookies['messages'] = 'x'
        self.assertIsNone(self.status(self.client.get(self.home)))

    def test_responses_vary_on_cookie(self):
        self.assertIn('Cookie', self.client.get(self.home).headers['Vary'])
        self.assertIn('Cookie', self.client.get(self.home).headers['Vary'])  # also on a cache hit

    def test_zero_seconds_turns_the_cache_off(self):
        with override_settings(PAGE_CACHE_SECONDS=0):
            self.assertIsNone(self.status(self.client.get(self.home)))
            self.assertIsNone(self.status(self.client.get(self.home)))

    def test_missing_poem_and_drafts_are_not_cached(self):
        draft = Poem(author=self.bob, title='Secret draft', text='x')
        draft.unpublish()
        draft.save()
        self.assertEqual(self.client.get(draft.get_absolute_url()).status_code, 404)
        self.assertEqual(self.client.get(reverse('core:poem', args=[99999])).status_code, 404)
        draft.publish()
        draft.save()
        self.assertContains(self.client.get(draft.get_absolute_url()), 'Secret draft')

    def test_a_broken_cache_never_breaks_the_page(self):
        from unittest import mock
        from .pagecache import invalidate_pages
        with mock.patch('core.pagecache._store', side_effect=OSError('disk full')):
            self.assertEqual(self.client.get(self.home).status_code, 200)
            self.assertEqual(self.client.get(self.url).status_code, 200)
            invalidate_pages()  # logs, does not raise

    # --- "clear on edit" ---
    def test_editing_a_poem_in_code_clears_cached_pages(self):
        self.client.get(self.url)
        self.client.get(self.home)
        self.poem.title = 'Renamed Poem'
        self.poem.save()
        page = self.client.get(self.url)
        self.assertEqual(self.status(page), 'MISS')
        self.assertContains(page, 'Renamed Poem')
        self.assertContains(self.client.get(self.home), 'Renamed Poem')

    def test_editing_a_poem_through_the_edit_page_clears_cached_pages(self):
        self.client.get(self.url)
        author = Client()
        author.login(username='bob', password=PW)
        response = author.post(reverse('core:poem_edit', args=[self.poem.pk]),
                               {'title': 'Edited By Poet', 'text': 'new words', 'tag': '', 'action': 'publish'})
        self.assertEqual(response.status_code, 302)
        page = self.client.get(self.url)  # a different, logged-out visitor
        self.assertContains(page, 'Edited By Poet')
        self.assertContains(page, 'new words')

    def test_deleting_a_poem_clears_cached_pages(self):
        self.assertContains(self.client.get(self.home), 'Cached Poem')
        self.client.get(self.url)
        self.poem.delete()
        self.assertNotContains(self.client.get(self.home), 'Cached Poem')
        self.assertEqual(self.client.get(self.url).status_code, 404)

    def test_new_comment_shows_for_logged_out_visitors_at_once(self):
        ann = make_user('ann')
        self.assertContains(self.client.get(self.url), 'No comments yet')
        commenter = Client()
        commenter.login(username='ann', password=PW)
        commenter.post(reverse('core:comment_add', args=[self.poem.pk]), {'text': 'Lovely lines'})
        self.assertContains(self.client.get(self.url), 'Lovely lines')

    def test_deleting_a_comment_clears_cached_pages(self):
        ann = make_user('ann')
        comment = Comment.objects.create(user=ann, poem=self.poem, text='Rude words')
        self.assertContains(self.client.get(self.url), 'Rude words')
        author = Client()
        author.login(username='bob', password=PW)
        author.post(reverse('core:comment_delete', args=[comment.pk]))
        self.assertNotContains(self.client.get(self.url), 'Rude words')

    def test_featured_poem_change_clears_cached_home(self):
        other = Poem(author=self.bob, title='Second Poem', text='y')
        other.publish()
        other.save()
        self.poem.is_featured = True
        self.poem.save()
        self.assertContains(self.client.get(self.home), 'Featured poem')
        other.is_featured = True
        other.save()  # also un-features self.poem with a bulk update
        page = self.client.get(self.home)
        self.assertEqual(page.content.count(b'Featured poem'), 1)

    # --- moderation must take effect at once ---
    def test_moderator_hide_and_unhide_take_effect_at_once(self):
        from .admin import hide, unhide
        self.assertContains(self.client.get(self.home), 'Cached Poem')
        self.client.get(self.url)
        hide(None, None, Poem.objects.filter(pk=self.poem.pk))
        self.assertNotContains(self.client.get(self.home), 'Cached Poem')
        self.assertEqual(self.client.get(self.url).status_code, 404)
        unhide(None, None, Poem.objects.filter(pk=self.poem.pk))  # uses update(): must clear by hand
        self.assertContains(self.client.get(self.home), 'Cached Poem')

    def test_hiding_a_comment_takes_effect_at_once(self):
        from .admin import hide
        ann = make_user('ann')
        comment = Comment.objects.create(user=ann, poem=self.poem, text='Spam spam')
        self.assertContains(self.client.get(self.url), 'Spam spam')
        hide(None, None, Comment.objects.filter(pk=comment.pk))
        self.assertNotContains(self.client.get(self.url), 'Spam spam')

    def test_suspending_and_reactivating_users_take_effect_at_once(self):
        from django.contrib import admin
        from django.test import RequestFactory
        from accounts.admin import PoetAdmin
        boss = User.objects.create_superuser(username='boss', email='boss@example.com', password=PW)
        request = RequestFactory().post('/')
        request.user = boss
        request._messages = type('M', (), {'add': lambda *a, **k: None})()
        mod = PoetAdmin(User, admin.site)
        self.assertContains(self.client.get(self.home), 'Cached Poem')
        self.client.get(self.url)
        mod.suspend_users(request, User.objects.filter(pk=self.bob.pk))  # uses update()
        self.assertNotContains(self.client.get(self.home), 'Cached Poem')
        self.assertEqual(self.client.get(self.url).status_code, 404)
        mod.reactivate_users(request, User.objects.filter(pk=self.bob.pk))
        self.assertContains(self.client.get(self.home), 'Cached Poem')

    def test_report_action_hide_and_suspend_takes_effect_at_once(self):
        from django.contrib import admin
        from django.test import RequestFactory
        from .admin import ReportAdmin
        ann = make_user('ann')
        report = Report.objects.create(reporter=ann, poem=self.poem, reason='spam')
        self.assertContains(self.client.get(self.home), 'Cached Poem')
        request = RequestFactory().post('/')
        request._messages = type('M', (), {'add': lambda *a, **k: None})()
        ReportAdmin(Report, admin.site).hide_and_suspend_author(request, Report.objects.filter(pk=report.pk))
        self.assertNotContains(self.client.get(self.home), 'Cached Poem')

    # --- things that must NOT wipe the cache, or it would never help ---
    def test_profile_change_clears_but_login_does_not(self):
        self.client.get(self.home)
        Client().login(username='bob', password=PW)  # only touches last_login
        self.assertEqual(self.status(self.client.get(self.home)), 'HIT')
        self.bob.display_name = 'Robert Frost'
        self.bob.save()
        self.assertContains(self.client.get(self.home), 'Robert Frost')

    def test_hearts_and_bookmarks_do_not_clear_the_cache(self):
        ann = make_user('ann')
        self.client.get(self.home)
        self.client.get(self.url)
        reader = Client()
        reader.login(username='ann', password=PW)
        reader.post(reverse('core:heart', args=[self.poem.pk]))
        reader.post(reverse('core:bookmark', args=[self.poem.pk]))
        self.assertEqual(self.status(self.client.get(self.home)), 'HIT')
        self.assertEqual(self.status(self.client.get(self.url)), 'HIT')


class SpeedAndUptimeTests(TestCase):
    def test_html_is_gzipped_when_the_browser_accepts_it(self):
        response = self.client.get(reverse('core:home'), HTTP_ACCEPT_ENCODING='gzip')
        self.assertEqual(response.headers['Content-Encoding'], 'gzip')
        self.assertIn('Accept-Encoding', response.headers['Vary'])
        self.assertNotIn('Content-Encoding', self.client.get(reverse('core:home')).headers)

    def test_health_answers_head_requests_without_touching_the_database(self):
        # Uptime bots often use HEAD. Neither kind of request may wake Neon.
        with self.assertNumQueries(0):
            head = self.client.head('/health')
            get = self.client.get('/health')
        self.assertEqual(head.status_code, 200)
        self.assertEqual(get.status_code, 200)
        self.assertIn('no-store', get.headers['Cache-Control'])

    def test_health_ignores_cookies_and_stays_query_free(self):
        self.client.cookies['sessionid'] = 'not-a-real-session'
        with self.assertNumQueries(0):
            self.assertEqual(self.client.get('/health').status_code, 200)

    def test_clearing_pages_does_not_reset_rate_limits(self):
        from . import ratelimit
        from .pagecache import invalidate_pages
        ratelimit.over_limit('t', 'y', 5, 60)
        invalidate_pages()
        self.assertEqual(ratelimit.current('t', 'y'), 1)


# ---------- Phase 9: launch ----------

class SharePreviewTests(TestCase):
    def setUp(self):
        self.bob = make_user('bob')

    def poem(self, text='first line\nsecond <b>line</b>\n\nthird "q"', **extra):
        poem = Poem(author=self.bob, title='Tea Before Dawn', text=text, **extra)
        poem.publish()
        poem.save()
        return poem

    def test_poem_page_has_title_and_preview_tags(self):
        poem = self.poem()
        page = self.client.get(poem.get_absolute_url())
        self.assertContains(page, '<meta property="og:title" content="Tea Before Dawn by bob">', html=False)
        self.assertContains(page, 'content="first line / second &lt;b&gt;line&lt;/b&gt; / third &quot;q&quot;"')
        self.assertNotContains(page, 'content="first line / second <b>')  # poem text can never break out of the tag
        self.assertContains(page, '<meta property="og:url" content="http://testserver%s">' % poem.get_absolute_url())
        self.assertContains(page, '<title>Tea Before Dawn by @bob · Poets Hub</title>', html=False)

    def test_preview_is_short_and_skips_blank_lines(self):
        poem = self.poem(text='\n\n' + 'word ' * 200)
        self.assertLessEqual(len(poem.share_description), 160)
        self.assertEqual(self.poem(text='a\n\n\nb').share_description, 'a / b')

    def test_drafts_and_hidden_poems_are_noindex_and_have_no_preview(self):
        draft = Poem(author=self.bob, title='Private', text='secret words')
        draft.unpublish()
        draft.save()
        hidden = self.poem(text='hidden words', is_hidden=True)
        self.client.login(username='bob', password=PW)
        for poem in (draft, hidden):
            page = self.client.get(poem.get_absolute_url())
            self.assertContains(page, '<meta name="robots" content="noindex">')
            self.assertNotContains(page, 'og:description')
            self.assertNotContains(page, 'content="secret words"')

    def test_profile_page_has_preview_tags(self):
        self.bob.bio = 'Writes about tea & rain'
        self.bob.save()
        page = self.client.get(reverse('poet_profile', args=['bob']))
        self.assertContains(page, '<meta property="og:title" content="bob (@bob) on Poets Hub">')
        self.assertContains(page, 'content="Writes about tea &amp; rain"')
        self.assertContains(page, 'http://testserver/u/bob/')
        self.bob.bio = ''
        self.bob.save()
        self.assertContains(self.client.get(reverse('poet_profile', args=['bob'])), 'Poems by bob on Poets Hub.')

    def test_other_pages_get_site_wide_preview(self):
        self.assertContains(self.client.get(reverse('core:home')), '<meta property="og:site_name" content="Poets Hub">')


class ErrorPageTests(TestCase):
    def test_custom_404_for_unknown_urls_poems_and_poets(self):
        for url in ['/no/such/page/', '/poem/99999/', '/u/nobody/']:
            response = self.client.get(url)
            self.assertContains(response, 'find that page', status_code=404)
            self.assertContains(response, 'noindex', status_code=404)
            self.assertContains(response, reverse('core:home'), status_code=404)

    def test_500_page_is_standalone_and_needs_no_database(self):
        from django.test import RequestFactory
        from django.views.defaults import server_error
        with self.assertNumQueries(0):
            response = server_error(RequestFactory().get('/'))
        self.assertEqual(response.status_code, 500)
        self.assertIn(b'Something went wrong', response.content)
        self.assertNotIn(b'/static/', response.content)  # no outside files, so it still works when things are broken

    def test_expired_form_shows_friendly_403(self):
        strict = Client(enforce_csrf_checks=True)
        response = strict.post(reverse('accounts:login'), {'username': 'a', 'password': 'b'})
        self.assertContains(response, 'That page expired', status_code=403)

    def test_403_page_exists(self):
        from django.template.loader import render_to_string
        self.assertIn("can't open that page", render_to_string('403.html'))


# ---------- Email through Brevo ----------

class BrevoBackendTests(TestCase):
    def send(self, message, api_key='test-key', **options):
        from unittest import mock
        from .brevo import BrevoEmailBackend
        with mock.patch('core.brevo.request.urlopen') as urlopen:
            urlopen.return_value.__enter__.return_value.status = options.pop('status', 201)
            sent = BrevoEmailBackend(api_key=api_key, **options).send_messages([message])
        return sent, urlopen

    def message(self, **extra):
        from django.core.mail import EmailMessage
        defaults = dict(subject='Verify', body='Click the link', from_email='Poets Hub <hello@poets.example>',
                        to=['ann@example.com'])
        defaults.update(extra)
        return EmailMessage(**defaults)

    def test_sends_a_json_request_to_the_brevo_api_over_https(self):
        import json
        sent, urlopen = self.send(self.message())
        self.assertEqual(sent, 1)
        req = urlopen.call_args.args[0]
        self.assertEqual(req.full_url, 'https://api.brevo.com/v3/smtp/email')
        self.assertEqual(req.get_method(), 'POST')
        self.assertEqual(req.get_header('Api-key'), 'test-key')
        self.assertEqual(json.loads(req.data), {
            'sender': {'name': 'Poets Hub', 'email': 'hello@poets.example'},
            'to': [{'email': 'ann@example.com'}],
            'subject': 'Verify',
            'textContent': 'Click the link',
        })
        self.assertEqual(urlopen.call_args.kwargs['timeout'], 10)

    def test_sender_without_a_name_and_default_sender(self):
        import json
        _, urlopen = self.send(self.message(from_email='hello@poets.example'))
        self.assertEqual(json.loads(urlopen.call_args.args[0].data)['sender'], {'email': 'hello@poets.example'})
        with override_settings(DEFAULT_FROM_EMAIL='Poets Hub <no-reply@poets.example>'):
            _, urlopen = self.send(self.message(from_email=None))
        self.assertEqual(json.loads(urlopen.call_args.args[0].data)['sender']['email'], 'no-reply@poets.example')

    def test_html_alternative_is_passed_along(self):
        import json
        from django.core.mail import EmailMultiAlternatives
        message = EmailMultiAlternatives('Hi', 'plain', 'a@poets.example', ['b@example.com'])
        message.attach_alternative('<p>rich</p>', 'text/html')
        _, urlopen = self.send(message)
        data = json.loads(urlopen.call_args.args[0].data)
        self.assertEqual((data['textContent'], data['htmlContent']), ('plain', '<p>rich</p>'))

    def test_brevo_error_is_raised_and_logged_without_the_key(self):
        import io
        from unittest import mock
        from urllib import error
        from .brevo import BrevoEmailBackend
        boom = error.HTTPError('https://api.brevo.com', 400, 'Bad Request', {}, io.BytesIO(b'{"message":"sender not valid"}'))
        with mock.patch('core.brevo.request.urlopen', side_effect=boom), \
                self.assertLogs('core.brevo', level='ERROR') as logs:
            with self.assertRaises(error.HTTPError):
                BrevoEmailBackend(api_key='secret-key').send_messages([self.message()])
        self.assertIn('400', logs.output[0])
        self.assertIn('sender not valid', logs.output[0])
        self.assertNotIn('secret-key', logs.output[0])

    def test_fail_silently_returns_zero_instead_of_raising(self):
        from unittest import mock
        from .brevo import BrevoEmailBackend
        with mock.patch('core.brevo.request.urlopen', side_effect=OSError('offline')), self.assertLogs('core.brevo', 'ERROR'):
            self.assertEqual(BrevoEmailBackend(api_key='k', fail_silently=True).send_messages([self.message()]), 0)

    def test_missing_key_is_a_clear_error(self):
        from django.core.exceptions import ImproperlyConfigured
        from .brevo import BrevoEmailBackend
        with override_settings(BREVO_API_KEY=''), self.assertRaises(ImproperlyConfigured):
            BrevoEmailBackend().send_messages([self.message()])

    def test_attachments_and_empty_recipient_lists(self):
        message = self.message()
        message.attach('a.txt', 'x', 'text/plain')
        with self.assertRaises(ValueError):
            self.send(message)
        sent, urlopen = self.send(self.message(to=[]))
        self.assertEqual(sent, 0)
        urlopen.assert_not_called()
