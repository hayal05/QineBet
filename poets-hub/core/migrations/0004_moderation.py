import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models
from django.db.models import Q


class Migration(migrations.Migration):

    dependencies = [
        ('core', '0003_reactions_comments'),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.AddField(
            model_name='poem',
            name='is_hidden',
            field=models.BooleanField(default=False, help_text='Hidden by a moderator. Only the author and staff can still open it.'),
        ),
        migrations.AddField(
            model_name='comment',
            name='is_hidden',
            field=models.BooleanField(default=False),
        ),
        migrations.CreateModel(
            name='Report',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('reason', models.CharField(choices=[('spam', 'Spam or advertising'), ('abuse', 'Harassment or abuse'), ('hate', 'Hateful or violent content'), ('copyright', "Someone else's work"), ('other', 'Something else')], max_length=12)),
                ('note', models.CharField(blank=True, max_length=300)),
                ('status', models.CharField(choices=[('open', 'Open'), ('resolved', 'Resolved'), ('dismissed', 'Dismissed')], default='open', max_length=10)),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('comment', models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.CASCADE, related_name='reports', to='core.comment')),
                ('poem', models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.CASCADE, related_name='reports', to='core.poem')),
                ('reporter', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='reports', to=settings.AUTH_USER_MODEL)),
            ],
            options={
                'indexes': [models.Index(fields=['status', '-created_at'], name='report_status_idx')],
                'constraints': [
                    models.CheckConstraint(condition=(Q(poem__isnull=False, comment__isnull=True) | Q(poem__isnull=True, comment__isnull=False)), name='report_one_target'),
                    models.UniqueConstraint(fields=('reporter', 'poem'), condition=Q(poem__isnull=False), name='unique_poem_report'),
                    models.UniqueConstraint(fields=('reporter', 'comment'), condition=Q(comment__isnull=False), name='unique_comment_report'),
                ],
            },
        ),
    ]
