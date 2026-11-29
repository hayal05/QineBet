import re
import time

from django.contrib.auth import get_user_model
from django.core import mail
from django.contrib.auth.hashers import check_password, make_password
from core.testing import TestCase
from django.urls import reverse


User = get_user_model()
GOOD = 'Sunrise-Poem-2026!'


def make_user(username='ananya', email='ananya@example.com', password=GOOD, **extra):
    return User.objects.create_user(username=username, email=email, password=password, **extra)


class SignUpTests(TestCase):
    def post(self, **over):
        data = {'username': 'ananya', 'email': 'ananya@example.com', 'password': GOOD}
        data.update(over)
        return self.client.post(reverse('accounts:signup'), data)

    def test_signup_creates_user_without_logging_in_and_sends_verification(self):
        response = self.post(username='Ananya_W', email='Ananya@Example.com')
        self.assertEqual(response.status_code, 200)
        self.assertTemplateUsed(response, 'accounts/verification_pending.html')
        user = User.objects.get(username='ananya_w')
        self.assertEqual(user.email, 'ananya@example.com')
        self.assertFalse(user.email_verified)
        self.assertNotIn('_auth_user_id', self.client.session)
        self.assertEqual(self.client.session['pending_verification_user_id'], user.pk)
        self.assertEqual(len(mail.outbox), 1)
        self.assertRegex(mail.outbox[0].body, r'(?<!\d)\d{6}(?!\d)')

    def test_username_taken_is_case_insensitive(self):
        make_user(username='ananya', email='a@example.com')
        response = self.post(username='ANANYA', email='b@example.com')
        self.assertContains(response, 'That username is taken.')
        self.assertEqual(User.objects.count(), 1)

    def test_email_taken(self):
        make_user(username='first', email='dup@example.com')
        response = self.post(username='second', email='DUP@example.com')
        self.assertContains(response, 'already exists')
        self.assertEqual(User.objects.count(), 1)

    def test_bad_usernames_rejected(self):
        for bad in ['ab', 'has space', 'bad-char!', 'x' * 31]:
            response = self.post(username=bad)
            self.assertEqual(response.status_code, 200, bad)
            self.assertEqual(User.objects.count(), 0, bad)

    def test_weak_or_common_password_rejected(self):
        for bad in ['short', 'password', '12345678', 'ananya123']:
            response = self.post(password=bad)
            self.assertEqual(response.status_code, 200, bad)
        self.assertEqual(User.objects.count(), 0)

    def test_signup_still_works_if_email_fails(self):
        from unittest import mock
        with mock.patch('accounts.views.send_mail', side_effect=OSError('smtp down')), \
                self.assertLogs('accounts.views', level='ERROR'):
            response = self.post()
        self.assertEqual(response.status_code, 200)
        self.assertTemplateUsed(response, 'accounts/verification_pending.html')
        self.assertTrue(User.objects.filter(username='ananya').exists())

    def test_signup_page_redirects_when_logged_in(self):
        make_user()
        self.client.login(username='ananya', password=GOOD)
        self.assertRedirects(self.client.get(reverse('accounts:signup')), reverse('core:home'))


class LoginLogoutTests(TestCase):
    def setUp(self):
        self.user = make_user()
        User.objects.filter(pk=self.user.pk).update(email_verified=True)

    def test_login_with_username_email_and_mixed_case(self):
        User.objects.filter(pk=self.user.pk).update(email_verified=True)
        for ident in ['ananya', 'ANANYA', 'ananya@example.com', 'Ananya@Example.COM']:
            self.client.logout()
            response = self.client.post(reverse('accounts:login'), {'username': ident, 'password': GOOD})
            self.assertRedirects(response, reverse('core:home'), msg_prefix=ident)

    def test_wrong_password_is_generic(self):
        response = self.client.post(reverse('accounts:login'), {'username': 'ananya', 'password': 'nope'})
        self.assertContains(response, 'Wrong username/email or password.')

    def test_unknown_user_gets_same_message(self):
        response = self.client.post(reverse('accounts:login'), {'username': 'ghost', 'password': 'x'})
        self.assertContains(response, 'Wrong username/email or password.')

    def test_open_redirect_is_blocked(self):
        response = self.client.post(reverse('accounts:login') + '?next=https://evil.example/',
                                    {'username': 'ananya', 'password': GOOD, 'next': 'https://evil.example/'})
        self.assertRedirects(response, reverse('core:home'))

    def test_logout_requires_post(self):
        self.client.login(username='ananya', password=GOOD)
        self.assertEqual(self.client.get(reverse('accounts:logout')).status_code, 405)
        self.assertIn('_auth_user_id', self.client.session)
        self.client.post(reverse('accounts:logout'))
        self.assertNotIn('_auth_user_id', self.client.session)


class VerifyEmailTests(TestCase):
    def setUp(self):
        self.user = make_user()
        session = self.client.session
        session['pending_verification_user_id'] = self.user.pk
        session.save()
        self.set_code()

    def set_code(self, code='123456', expires_at=None):
        session = self.client.session
        session['verification_code_hash'] = make_password(code)
        session['verification_code_expires_at'] = expires_at or time.time() + 600
        session['verification_code_attempts'] = 0
        session['verification_sent_at'] = time.time()
        session.save()

    def verify(self, code):
        return self.client.post(reverse('accounts:verify_email'), {'code': code})

    def test_valid_otp_verifies_and_redirects_to_login(self):
        response = self.verify('123456')
        self.user.refresh_from_db()
        self.assertTrue(self.user.email_verified)
        self.assertRedirects(response, reverse('accounts:login'))
        self.assertNotIn('pending_verification_user_id', self.client.session)

    def test_incorrect_otp_does_not_verify(self):
        response = self.verify('654321')
        self.user.refresh_from_db()
        self.assertFalse(self.user.email_verified)
        self.assertRedirects(response, reverse('accounts:verification_pending'))
        self.assertEqual(self.client.session['verification_code_attempts'], 1)

    def test_otp_must_be_six_digits(self):
        self.verify('12345')
        self.assertEqual(self.client.session['verification_code_attempts'], 1)
        self.verify('abcdef')
        self.assertEqual(self.client.session['verification_code_attempts'], 2)

    def test_expired_otp_is_rejected(self):
        self.set_code(expires_at=time.time() - 1)
        self.verify('123456')
        self.user.refresh_from_db()
        self.assertFalse(self.user.email_verified)

    def test_five_incorrect_attempts_require_a_new_code(self):
        for _ in range(5):
            self.verify('000000')
        self.assertNotIn('verification_code_hash', self.client.session)
        self.user.refresh_from_db()
        self.assertFalse(self.user.email_verified)

    def test_resend_is_available_before_login_and_post_only(self):
        self.client.session['verification_sent_at'] = 0
        self.client.session.save()
        self.assertEqual(self.client.get(reverse('accounts:resend_verification')).status_code, 405)
        self.assertEqual(self.client.post(reverse('accounts:resend_verification')).status_code, 302)
        self.assertEqual(len(mail.outbox), 1)
        self.assertRegex(mail.outbox[0].body, r'(?<!\d)\d{6}(?!\d)')

    def test_resend_has_cooldown(self):
        self.client.session['verification_sent_at'] = 0
        self.client.session.save()
        self.client.post(reverse('accounts:resend_verification'))
        self.client.post(reverse('accounts:resend_verification'))
        self.assertEqual(len(mail.outbox), 1)

    def test_resend_replaces_the_previous_code(self):
        self.client.session['verification_sent_at'] = 0
        self.client.session.save()
        self.client.post(reverse('accounts:resend_verification'))
        code = re.search(r'(?<!\d)(\d{6})(?!\d)', mail.outbox[0].body).group(1)
        active_hash = self.client.session['verification_code_hash']
        self.assertTrue(check_password(code, active_hash))
        self.assertFalse(check_password('123456', active_hash))

    def test_unverified_user_cannot_log_in(self):
        self.client.session.flush()
        response = self.client.post(reverse('accounts:login'), {'username': 'ananya', 'password': GOOD})
        self.assertContains(response, 'Verify your email address before logging in.')
        self.assertNotIn('_auth_user_id', self.client.session)

    def test_banner_shows_only_for_unverified(self):
        self.client.force_login(self.user)
        self.assertContains(self.client.get(reverse('core:home')), 'Please verify your email')
        User.objects.filter(pk=self.user.pk).update(email_verified=True)
        self.assertNotContains(self.client.get(reverse('core:home')), 'Please verify your email')


class PasswordResetTests(TestCase):
    def setUp(self):
        self.user = make_user()

    def test_full_reset_flow(self):
        response = self.client.post(reverse('accounts:password_reset'), {'email': 'ANANYA@example.com'})
        self.assertRedirects(response, reverse('accounts:password_reset_done'))
        self.assertEqual(len(mail.outbox), 1)
        link = re.search(r'https?://[^/]+(/accounts/reset/\S+)', mail.outbox[0].body).group(1)
        response = self.client.get(link, follow=True)
        self.assertContains(response, 'Choose a new password')
        post_url = response.request['PATH_INFO']
        response = self.client.post(post_url, {'new_password1': 'Another-Strong-Pass-77', 'new_password2': 'Another-Strong-Pass-77'})
        self.assertRedirects(response, reverse('accounts:password_reset_complete'))
        self.assertTrue(self.client.login(username='ananya', password='Another-Strong-Pass-77'))

    def test_unknown_email_looks_the_same_and_sends_nothing(self):
        response = self.client.post(reverse('accounts:password_reset'), {'email': 'nobody@example.com'})
        self.assertRedirects(response, reverse('accounts:password_reset_done'))
        self.assertEqual(len(mail.outbox), 0)

    def test_email_failure_still_shows_the_normal_page_and_is_logged(self):
        from unittest import mock
        from django.core.mail import EmailMultiAlternatives
        with mock.patch.object(EmailMultiAlternatives, 'send', side_effect=OSError('email service down')), \
                self.assertLogs('accounts.forms', level='ERROR'):
            response = self.client.post(reverse('accounts:password_reset'), {'email': 'ananya@example.com'})
        self.assertRedirects(response, reverse('accounts:password_reset_done'))  # same answer as an unknown email


class ProfileTests(TestCase):
    def setUp(self):
        self.ann = make_user('ann', 'ann@example.com', display_name='Ann Poet', bio='Writes at night.', location='Addis Ababa')
        self.bob = make_user('bob', 'bob@example.com')

    def poem(self, author, title, published=True):
        from core.models import Poem
        p = Poem(author=author, title=title, text='line one\nline two')
        p.publish() if published else p.unpublish()
        p.save()
        return p

    def test_profile_is_public_and_shows_fields_and_stats(self):
        self.poem(self.ann, 'Visible')
        response = self.client.get(reverse('poet_profile', args=['ann']))
        self.assertContains(response, 'Ann Poet')
        self.assertContains(response, '@ann')
        self.assertContains(response, 'Writes at night.')
        self.assertContains(response, 'Addis Ababa')
        self.assertContains(response, 'Joined')
        self.assertContains(response, 'Visible')
        self.assertEqual(response.context['poem_count'], 1)
        self.assertContains(response, 'data-url="http://testserver/u/ann/"')

    def test_profile_hides_drafts_and_is_case_insensitive(self):
        self.poem(self.ann, 'Secret draft', published=False)
        response = self.client.get(reverse('poet_profile', args=['ANN']))
        self.assertEqual(response.status_code, 200)
        self.assertNotContains(response, 'Secret draft')
        self.assertEqual(response.context['poem_count'], 0)

    def test_unknown_or_inactive_user_404(self):
        self.assertEqual(self.client.get(reverse('poet_profile', args=['nobody'])).status_code, 404)
        self.bob.is_active = False
        self.bob.save()
        self.assertEqual(self.client.get(reverse('poet_profile', args=['bob'])).status_code, 404)

    def test_edit_link_only_for_owner(self):
        url = reverse('poet_profile', args=['ann'])
        self.assertNotContains(self.client.get(url), 'Edit Profile')
        self.client.login(username='bob', password=GOOD)
        self.assertNotContains(self.client.get(url), 'Edit Profile')
        self.client.login(username='ann', password=GOOD)
        self.assertContains(self.client.get(url), 'Edit Profile')

    def test_nav_profile_redirects(self):
        self.assertEqual(self.client.get(reverse('core:profile')).status_code, 302)
        self.client.login(username='ann', password=GOOD)
        self.assertRedirects(self.client.get(reverse('core:profile')), reverse('poet_profile', args=['ann']))

    def test_edit_requires_login(self):
        response = self.client.get(reverse('accounts:profile_edit'))
        self.assertEqual(response.status_code, 302)
        self.assertIn('/accounts/login', response['Location'])

    def test_edit_changes_only_own_profile_and_allowed_fields(self):
        self.client.login(username='bob', password=GOOD)
        response = self.client.post(reverse('accounts:profile_edit'), {
            'display_name': '  Bob   B  ', 'bio': 'Hi\nthere', 'location': 'Oslo',
            'username': 'hacked', 'email_verified': 'on', 'avatar_url': 'https://evil.example/x.png',
        })
        self.assertRedirects(response, reverse('poet_profile', args=['bob']))
        self.bob.refresh_from_db()
        self.assertEqual((self.bob.display_name, self.bob.bio, self.bob.location), ('Bob B', 'Hi there', 'Oslo'))
        self.assertEqual(self.bob.username, 'bob')
        self.assertFalse(self.bob.email_verified)
        self.assertEqual(self.bob.avatar_url, '')
        self.ann.refresh_from_db()
        self.assertEqual(self.ann.display_name, 'Ann Poet')

    def test_bio_limit(self):
        self.client.login(username='ann', password=GOOD)
        response = self.client.post(reverse('accounts:profile_edit'), {'display_name': 'A', 'bio': 'x' * 201, 'location': ''})
        self.assertEqual(response.status_code, 200)
        self.ann.refresh_from_db()
        self.assertEqual(self.ann.bio, 'Writes at night.')

    def test_profile_text_is_escaped(self):
        self.ann.bio = '<b>bold</b>'
        self.ann.save()
        self.assertNotContains(self.client.get(reverse('poet_profile', args=['ann'])), '<b>bold</b>')


class SignupAndLoginSafetyTests(TestCase):
    def signup(self, i, **extra):
        return self.client.post(reverse('accounts:signup'), {
            'username': f'user{i}', 'email': f'user{i}@example.com', 'password': GOOD, **extra})

    def test_signup_rate_limit_per_ip(self):
        for i in range(10):
            self.client.logout()
            self.assertEqual(self.signup(i).status_code, 302)
        self.client.logout()
        self.assertEqual(self.signup(99).status_code, 429)
        self.assertFalse(User.objects.filter(username='user99').exists())

    def test_login_locks_after_repeated_failures_for_one_username(self):
        make_user('ananya')
        url = reverse('accounts:login')
        for _ in range(5):
            self.client.post(url, {'username': 'ananya', 'password': 'wrong-password-1'})
        # Even the right password is refused while locked
        self.assertEqual(self.client.post(url, {'username': 'ananya', 'password': GOOD}).status_code, 429)

    def test_login_works_normally_before_the_limit(self):
        user = make_user('ananya')
        User.objects.filter(pk=user.pk).update(email_verified=True)
        url = reverse('accounts:login')
        self.client.post(url, {'username': 'ananya', 'password': 'wrong-password-1'})
        self.assertEqual(self.client.post(url, {'username': 'ananya', 'password': GOOD}).status_code, 302)

    def test_login_ip_limit(self):
        url = reverse('accounts:login')
        for i in range(20):
            self.client.post(url, {'username': f'nobody{i}', 'password': 'x'})
        self.assertEqual(self.client.post(url, {'username': 'another', 'password': 'x'}).status_code, 429)

    def test_suspended_user_cannot_log_in(self):
        user = make_user('ananya')
        user.is_active = False
        user.save()
        response = self.client.post(reverse('accounts:login'), {'username': 'ananya', 'password': GOOD})
        self.assertEqual(response.status_code, 200)
        self.assertNotIn('_auth_user_id', self.client.session)
