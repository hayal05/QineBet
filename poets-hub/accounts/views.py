import logging
import secrets
import time

from django.contrib import messages
from django.contrib.auth import get_user_model, login
from django.contrib.auth.decorators import login_required
from django.contrib.auth.views import LoginView
from django.contrib.auth.hashers import check_password, make_password
from django.core.mail import send_mail
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.views.decorators.http import require_POST

from core import ratelimit
from core.models import Follow
from core.views import too_many_requests

from .forms import LoginForm, ProfileForm, SignUpForm

logger = logging.getLogger(__name__)
User = get_user_model()

OTP_LENGTH = 6
OTP_MAX_AGE = 10 * 60  # 10 minutes
OTP_MAX_ATTEMPTS = 5
RESEND_COOLDOWN = 60  # seconds


def send_verification_email(user, code):
    """Send a short-lived email verification code."""
    body = (
        f'Welcome to Poets Hub!\\n\\n'
        f'Your email verification code is: {code}\\n\\n'
        f'This code expires in 10 minutes. You can request a new code from the verification screen.\\n\\n'
        f'If you did not create this account, you can ignore this email.\\n'
    )
    try:
        send_mail('Your Poets Hub verification code', body, None, [user.email])
    except Exception:
        logger.exception('Could not send verification code to user %s', user.pk)
        return False
    return True


def issue_verification_code(request, user):
    code = f'{secrets.randbelow(10 ** OTP_LENGTH):0{OTP_LENGTH}d}'
    request.session['verification_code_hash'] = make_password(code)
    request.session['verification_code_expires_at'] = time.time() + OTP_MAX_AGE
    request.session['verification_code_attempts'] = 0
    request.session['verification_sent_at'] = time.time()
    return send_verification_email(user, code)


SIGNUPS_PER_IP_PER_HOUR = 10
LOGINS_PER_IP = 20          # attempts per 10 minutes
LOGIN_FAILS_PER_NAME = 5    # wrong passwords per 15 minutes for one username


def signup(request):
    if request.user.is_authenticated:
        return redirect('core:home')
    ip = ratelimit.client_ip(request)
    if request.method == 'POST' and ratelimit.over_limit('signup', ip, SIGNUPS_PER_IP_PER_HOUR, 3600):
        return too_many_requests(request)
    form = SignUpForm(request.POST or None)
    if request.method == 'POST':
        if form.is_valid():
            user = form.save()
            request.session['pending_verification_user_id'] = user.pk
            email_sent = issue_verification_code(request, user)
            return render(request, 'accounts/verification_pending.html', {
                'email': user.email,
                'email_sent': email_sent,
            })
    return render(request, 'accounts/signup.html', {'form': form})


class PoetLoginView(LoginView):
    template_name = 'accounts/login.html'
    authentication_form = LoginForm
    redirect_authenticated_user = True

    def _name(self):
        return self.request.POST.get('username', '').strip().lower()[:100]

    def post(self, request, *args, **kwargs):
        if ratelimit.over_limit('login-ip', ratelimit.client_ip(request), LOGINS_PER_IP, 600):
            return too_many_requests(request)
        if self._name() and ratelimit.current('login-fail', self._name()) >= LOGIN_FAILS_PER_NAME:
            return too_many_requests(request)
        return super().post(request, *args, **kwargs)

    def form_invalid(self, form):
        if self._name():
            ratelimit.hit('login-fail', self._name(), 900)
        return super().form_invalid(form)


@require_POST
def verify_email(request):
    user_id = request.session.get('pending_verification_user_id')
    user = User.objects.filter(pk=user_id, is_active=True).first() if user_id else None
    if user is None or user.email_verified:
        messages.error(request, 'Your verification session has expired. Please sign up or log in.')
        return redirect('accounts:signup')

    code = request.POST.get('code', '').strip()
    code_hash = request.session.get('verification_code_hash')
    expires_at = request.session.get('verification_code_expires_at', 0)
    if not code_hash or time.time() > expires_at:
        messages.error(request, 'Your code has expired. Request a new verification code.')
        return redirect('accounts:verification_pending')
    if not (code.isdigit() and len(code) == OTP_LENGTH and check_password(code, code_hash)):
        attempts = request.session.get('verification_code_attempts', 0) + 1
        request.session['verification_code_attempts'] = attempts
        if attempts >= OTP_MAX_ATTEMPTS:
            request.session.pop('verification_code_hash', None)
            request.session.pop('verification_code_expires_at', None)
            messages.error(request, 'Too many incorrect attempts. Request a new verification code.')
        else:
            messages.error(request, 'That code is incorrect. Please try again.')
        return redirect('accounts:verification_pending')

    user.email_verified = True
    user.save(update_fields=['email_verified'])
    for key in ('pending_verification_user_id', 'verification_code_hash',
                'verification_code_expires_at', 'verification_code_attempts',
                'verification_sent_at'):
        request.session.pop(key, None)
    messages.success(request, 'Email verified. You can now log in.')
    return redirect('accounts:login')


@require_POST
def resend_verification(request):
    user_id = request.session.get('pending_verification_user_id')
    user = User.objects.filter(pk=user_id, is_active=True).first() if user_id else None
    if user is None or user.email_verified:
        messages.error(request, 'Please create an account or start a new verification session.')
        return redirect('accounts:signup')
    last = request.session.get('verification_sent_at', 0)
    if time.time() - last < RESEND_COOLDOWN:
        messages.info(request, 'Please wait a minute before asking for another email.')
        return redirect('accounts:verification_pending')
    if issue_verification_code(request, user):
        messages.success(request, 'Verification email sent.')
    else:
        messages.warning(request, 'We could not send the email. Please try again later.')
    return redirect('accounts:verification_pending')


def verification_pending(request):
    user_id = request.session.get('pending_verification_user_id')
    user = User.objects.filter(pk=user_id, is_active=True).first() if user_id else None
    if user is None or user.email_verified:
        return redirect('accounts:login')
    return render(request, 'accounts/verification_pending.html', {
        'email': user.email,
        'email_sent': None,
    })


PROFILE_TABS = [('poems', 'Poems')]
PROFILE_POEM_LIMIT = 50  # simple pagination arrives in Phase 5


def profile(request, username):
    poet = get_object_or_404(User, username=username.lower(), is_active=True)
    visible = poet.poems.filter(status='published', is_hidden=False)
    poems = list(visible.order_by('-published_at')[:PROFILE_POEM_LIMIT])
    return render(request, 'accounts/profile.html', {
        'poet': poet,
        'poems': poems,
        'poem_count': visible.count(),
        'follower_count': poet.followers.count(),
        'following_count': poet.following.count(),
        'is_following': request.user.is_authenticated and poet.followers.filter(follower=request.user).exists(),
        'is_me': request.user.is_authenticated and request.user.pk == poet.pk,
        'tabs': PROFILE_TABS,
        'active_tab': 'poems',
        'share_url': request.build_absolute_uri(reverse('poet_profile', args=[poet.username])),
    })


@login_required
def profile_edit(request):
    # Always edits the logged-in user, never a user chosen by the URL.
    form = ProfileForm(request.POST or None, instance=request.user)
    if request.method == 'POST' and form.is_valid():
        form.save()
        messages.success(request, 'Profile updated.')
        return redirect('poet_profile', username=request.user.username)
    return render(request, 'accounts/profile_edit.html', {'form': form})


@login_required
@require_POST
def follow(request, username):
    poet = get_object_or_404(User, username=username.lower(), is_active=True)
    if poet.pk != request.user.pk:  # you cannot follow yourself
        Follow.objects.get_or_create(follower=request.user, followed=poet)
    return redirect('poet_profile', username=poet.username)


@login_required
@require_POST
def unfollow(request, username):
    poet = get_object_or_404(User, username=username.lower(), is_active=True)
    Follow.objects.filter(follower=request.user, followed=poet).delete()
    return redirect('poet_profile', username=poet.username)
