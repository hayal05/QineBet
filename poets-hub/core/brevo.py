"""Email backend that sends through Brevo's HTTPS API (no extra packages).

Why not SMTP: Render's free web services block outbound SMTP ports (25, 465, 587), so Brevo's SMTP
relay times out there. The API uses port 443 (normal HTTPS), which is never blocked.

Needs BREVO_API_KEY (an API key, not an SMTP key) and a DEFAULT_FROM_EMAIL that is a verified sender
in your Brevo account; Brevo refuses mail from any other address.
Plain-text mail only is used by this site; an HTML alternative is passed along if one is attached.
"""
import json
import logging
from email.utils import getaddresses, parseaddr
from urllib import error, request

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.core.mail.backends.base import BaseEmailBackend

logger = logging.getLogger(__name__)

API_URL = 'https://api.brevo.com/v3/smtp/email'


def _address(raw):
    name, email = parseaddr(raw)
    return {'name': name, 'email': email} if name else {'email': email}


class BrevoEmailBackend(BaseEmailBackend):
    def __init__(self, *args, api_key=None, timeout=10, **kwargs):
        super().__init__(*args, **kwargs)
        self.api_key = api_key or getattr(settings, 'BREVO_API_KEY', '')
        self.timeout = timeout

    def payload(self, message):
        data = {
            'sender': _address(message.from_email or settings.DEFAULT_FROM_EMAIL),
            'to': [_address(a) for a in message.to],
            'subject': message.subject,
            'textContent': message.body,
        }
        if message.cc:
            data['cc'] = [_address(a) for a in message.cc]
        if message.bcc:
            data['bcc'] = [_address(a) for a in message.bcc]
        reply_to = message.extra_headers.get('Reply-To') or ', '.join(message.reply_to or [])
        if reply_to:
            data['replyTo'] = _address(getaddresses([reply_to])[0][1])
        for content, mimetype in getattr(message, 'alternatives', []):
            if mimetype == 'text/html':
                data['htmlContent'] = content
        return data

    def _send(self, message):
        if message.attachments:
            raise ValueError('The Brevo backend does not support attachments.')
        req = request.Request(
            API_URL,
            data=json.dumps(self.payload(message)).encode('utf-8'),
            headers={'api-key': self.api_key, 'accept': 'application/json',
                     'content-type': 'application/json', 'user-agent': 'PoetsHub/1.0'},
            method='POST',
        )
        with request.urlopen(req, timeout=self.timeout) as response:
            return 200 <= response.status < 300

    def send_messages(self, email_messages):
        if not self.api_key:
            if self.fail_silently:
                return 0
            raise ImproperlyConfigured('BREVO_API_KEY is not set.')
        sent = 0
        for message in email_messages:
            if not message.recipients():
                continue
            try:
                if self._send(message):
                    sent += 1
            except error.HTTPError as exc:
                # Brevo explains problems in the body (for example "sender not valid"). The API key is never logged.
                logger.error('Brevo refused an email: HTTP %s %s', exc.code, exc.read(500).decode('utf-8', 'replace'))
                if not self.fail_silently:
                    raise
            except Exception:
                logger.exception('Could not reach Brevo')
                if not self.fail_silently:
                    raise
        return sent
