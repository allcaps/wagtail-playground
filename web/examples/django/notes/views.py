from django.contrib.auth.decorators import login_required
from django.shortcuts import redirect, render

from .forms import NoteForm
from .models import Note


def home(request):
    form = NoteForm(request.POST or None)
    if request.method == "POST" and form.is_valid():
        form.save()
        return redirect("home")
    return render(request, "notes/home.html", {
        "form": form, "notes": Note.objects.order_by("-pk"),
    })


@login_required
def private(request):
    return render(request, "notes/private.html")
