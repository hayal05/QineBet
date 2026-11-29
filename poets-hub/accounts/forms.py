import logging

from django import forms
from django.contrib.auth import get_user_model, password_validation
from django.core.exceptions import ValidationError
from django.contrib.auth.forms import AuthenticationForm, PasswordResetForm

from .models import username_validator

logger = logging.getLogger(__name__)

User = get_user_model()


class SignUpForm(forms.ModelForm):
    password = forms.CharField(
        label='Password', strip=False,
        widget=forms.PasswordInput(attrs={'autocomplete': 'new-password'}),
        help_text='At least 8 characters. Avoid common passwords.',
    )

    class Meta:
        model = User
        fields = ['username', 'email']
        labels = {'username': 'Username', 'email': 'Email'}
        help_texts = {'username': 'Your @handle. Letters, numbers, underscores.'}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields['username'].widget.attrs.update(
            {'autocomplete': 'username', 'autocapitalize': 'none', 'spellcheck': 'false'})
        self.fields['email'].widget.attrs.update({'autocomplete': 'email'})
        # The model validator is applied after lowercasing in clean_username
        self.fields['username'].validators = [v for v in self.fields['username'].validators
                                              if v is not username_validator]

    def clean_username(self):
        value = self.cleaned_data['username'].strip().lower()
        username_validator(value)
        return value

    def clean_email(self):
        return self.cleaned_data['email'].strip().lower()

    def clean(self):
        cleaned = super().clean()
        password = cleaned.get('password')
        if password:
            candidate = User(username=cleaned.get('username', ''), email=cleaned.get('email', ''))
            try:
                password_validation.validate_password(password, candidate)
            except forms.ValidationError as error:
                self.add_error('password', error)
        return cleaned

    def save(self, commit=True):
        user = super().save(commit=False)
        user.set_password(self.cleaned_data['password'])
        if commit:
            user.save()
        return user


class LoginForm(AuthenticationForm):
    """Log in with username or email."""

    username = forms.CharField(
        label='Username or email',
        widget=forms.TextInput(attrs={'autofocus': True, 'autocomplete': 'username',
                                      'autocapitalize': 'none', 'spellcheck': 'false'}),
    )
    password = forms.CharField(
        label='Password', strip=False,
        widget=forms.PasswordInput(attrs={'autocomplete': 'current-password'}),
    )
    error_messages = {
        'invalid_login': 'Wrong username/email or password.',
        'inactive': 'This account is inactive.',
    }

    def clean_username(self):
        raw = self.cleaned_data['username'].strip().lower()
        if '@' in raw:
            match = User.objects.filter(email=raw).values_list('username', flat=True).first()
            return match or raw
        return raw

    def clean(self):
        cleaned = super().clean()
        user = getattr(self, 'user_cache', None)
        if user is not None and not user.email_verified:
            raise ValidationError(
                'Verify your email address before logging in. Check your inbox for the verification link.'
            )
        return cleaned


class ProfileForm(forms.ModelForm):
    class Meta:
        model = User
        fields = ['display_name', 'bio', 'location']
        labels = {'display_name': 'Display name', 'bio': 'Bio', 'location': 'Location'}
        widgets = {
            'display_name': forms.TextInput(attrs={'maxlength': 60, 'autocomplete': 'name'}),
            'bio': forms.Textarea(attrs={'rows': 3, 'maxlength': 200}),
            'location': forms.TextInput(attrs={'maxlength': 60, 'autocomplete': 'off'}),
        }
        help_texts = {'bio': 'Up to 200 characters.'}

    def _clean_line(self, name):
        return ' '.join(self.cleaned_data.get(name, '').split())

    def clean_display_name(self):
        return self._clean_line('display_name')

    def clean_location(self):
        return self._clean_line('location')

    def clean_bio(self):
        return self._clean_line('bio')


class PoetPasswordResetForm(PasswordResetForm):
    """If the email service is down or misconfigured, show the normal "check your email" page anyway.

    A crash here would only happen for emails that have an account, which would tell a stranger which
    addresses are registered. The failure is written to the log instead.
    """

    def send_mail(self, *args, **kwargs):
        try:
            super().send_mail(*args, **kwargs)
        except Exception:
            logger.exception('Could not send a password reset email')
