"""Safely clear all database records and recreate the primary administrator."""

import os

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.management import BaseCommand, CommandError, call_command


class Command(BaseCommand):
    help = (
        "Delete every database record, then recreate one verified superuser. "
        "This does not delete migrations or application code."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "--confirm-reset",
            action="store_true",
            help="Required acknowledgement for this destructive operation.",
        )

    def handle(self, *args, **options):
        if not options["confirm_reset"]:
            raise CommandError(
                "No data was changed. Re-run with --confirm-reset only when "
                "you intend to permanently clear the entire database."
            )

        if settings.DEBUG or os.environ.get("DEBUG", "1") != "0":
            raise CommandError(
                "Refusing to reset while DEBUG is enabled. Set DEBUG=0 in the "
                "production environment before running this command."
            )

        if not os.environ.get("DATABASE_URL"):
            raise CommandError(
                "Refusing to reset: DATABASE_URL is not set. This command is "
                "intended for the configured production database."
            )

        username = os.environ.get("RESET_ADMIN_USERNAME", "").strip().lower()
        email = os.environ.get("RESET_ADMIN_EMAIL", "").strip().lower()
        password = os.environ.get("RESET_ADMIN_PASSWORD", "")

        if not username or not email or not password:
            raise CommandError(
                "Set RESET_ADMIN_USERNAME, RESET_ADMIN_EMAIL, and "
                "RESET_ADMIN_PASSWORD before running. No data was changed."
            )

        User = get_user_model()
        candidate = User(
            username=username,
            email=email,
            is_active=True,
            is_staff=True,
            is_superuser=True,
            email_verified=True,
        )

        # Validate the replacement administrator before deleting anything.
        try:
            User._meta.get_field("username").clean(username, candidate)
            User._meta.get_field("email").clean(email, candidate)
            validate_password(password, candidate)
        except Exception as exc:
            raise CommandError(
                f"Replacement administrator details are invalid: {exc}. "
                "No data was changed."
            ) from exc

        self.stdout.write(self.style.WARNING(
            "Clearing all records from the configured database..."
        ))
        call_command("flush", interactive=False, verbosity=0)

        User.objects.create_superuser(
            username=username,
            email=email,
            password=password,
            email_verified=True,
        )

        self.stdout.write(self.style.SUCCESS(
            f"Database cleared. New administrator created: {username} ({email})."
        ))
        self.stdout.write(
            "Remove RESET_ADMIN_USERNAME, RESET_ADMIN_EMAIL, and "
            "RESET_ADMIN_PASSWORD from the hosting environment now."
        )
