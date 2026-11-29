import re

from django import forms
from django.core.validators import MaxLengthValidator

from .models import Poem, Report

TAG_RE = re.compile(r'^[a-z0-9-]{1,30}$')


class PoemForm(forms.ModelForm):
    class Meta:
        model = Poem
        fields = ['title', 'text', 'tag']
        widgets = {
            'title': forms.TextInput(attrs={'maxlength': 120, 'autocomplete': 'off'}),
            'text': forms.Textarea(attrs={'rows': 14, 'spellcheck': 'true', 'wrap': 'soft'}),
            'tag': forms.TextInput(attrs={'maxlength': 30, 'autocomplete': 'off', 'placeholder': 'e.g. love'}),
        }
        help_texts = {'tag': 'Optional. One word, letters, numbers or hyphens.'}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        # Do not strip the text: leading spaces on the first line are part of the poem.
        self.fields['text'].strip = False
        self.fields['text'].validators.append(MaxLengthValidator(10000))

    def clean_title(self):
        return ' '.join(self.cleaned_data['title'].split())

    def clean_text(self):
        # Browsers send \r\n; store \n. Keep every other space and line break as typed.
        text = self.cleaned_data['text'].replace('\r\n', '\n').replace('\r', '\n').rstrip()
        if not text.strip():
            raise forms.ValidationError('Write something first.')
        return text

    def clean_tag(self):
        tag = self.cleaned_data.get('tag', '').strip().lstrip('#').lower()
        if tag and not TAG_RE.match(tag):
            raise forms.ValidationError('Use letters, numbers or hyphens only, no spaces.')
        return tag


class CommentForm(forms.Form):
    text = forms.CharField(max_length=1000, strip=False, widget=forms.Textarea(attrs={'rows': 3, 'maxlength': 1000}))

    def clean_text(self):
        text = self.cleaned_data['text'].replace('\r\n', '\n').replace('\r', '\n').strip()
        if not text:
            raise forms.ValidationError('Write something first.')
        return text


class ReportForm(forms.Form):
    reason = forms.ChoiceField(choices=Report.REASON_CHOICES, widget=forms.RadioSelect)
    note = forms.CharField(required=False, max_length=300, label='Anything we should know? (optional)',
                           widget=forms.Textarea(attrs={'rows': 3, 'maxlength': 300}))

    def clean_note(self):
        return ' '.join(self.cleaned_data.get('note', '').split())
