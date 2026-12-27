from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from fastapi.routing import APIRoute
from pydantic import BaseModel, Field, StringConstraints

from .service import Focus, Refused

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
Color = Annotated[str, StringConstraints(pattern=r"^#[0-9a-f]{6}$")]
Intention = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
Note = Annotated[str, StringConstraints(max_length=20_000)]
Minutes = Annotated[int, Field(ge=1, le=240)]
Corrected = Annotated[int, Field(ge=0)]


class StartIn(BaseModel):
    intention: Intention = ""
    category_id: int | None = None
    minutes: Minutes | None = None


class FinishIn(BaseModel):
    note: Note = ""
    corrected_minutes: Corrected | None = None
    rest: Literal["short", "long"] | None = None


class SessionPatch(BaseModel):
    note: Note = ""
    corrected_minutes: Corrected | None = None


class SettingsIn(BaseModel):
    focus_minutes: Minutes
    short_minutes: Annotated[int, Field(ge=1, le=60)]
    long_minutes: Annotated[int, Field(ge=1, le=120)]
    long_every: Annotated[int, Field(ge=2, le=12)]
    scene: Literal["dessin", "juno", "illustration", "clip"]
    animation: bool


class CategoryIn(BaseModel):
    name: Name
    color: Color
    subject_id: int | None = None


class CategoryPatch(BaseModel):
    name: Name = ""
    color: Color = ""
    subject_id: int | None = None
    archived: bool = False


class Route(APIRoute):
    """Turn a refusal from the module into a readable response."""

    def get_route_handler(self):
        handle = super().get_route_handler()

        async def wrapped(request):
            try:
                return await handle(request)
            except Refused as e:
                raise HTTPException(e.status, str(e)) from e
        return wrapped


class Module:
    def __init__(self, ctx):
        focus = Focus(ctx)
        self.router = r = APIRouter(route_class=Route)

        @r.get("/state")
        def state():
            return focus.state()

        @r.post("/start", status_code=201)
        def start(body: StartIn):
            return focus.start(body.intention, body.category_id, body.minutes)

        actions = {"pause": focus.pause, "resume": focus.resume, "end": focus.end,
                   "abandon": focus.abandon, "undo": focus.undo}

        @r.post("/sessions/{id}/finish")
        def finish(id: int, body: FinishIn):
            return focus.finish(id, body.note, body.corrected_minutes, body.rest)

        @r.post("/sessions/{id}/{action}")
        def act(id: int, action: Literal["pause", "resume", "end", "abandon", "undo"]):
            return actions[action](id)

        @r.get("/sessions")
        def history(before: int | None = None):
            return focus.history(before)

        @r.get("/sessions/{id}")
        def session(id: int):
            return focus.session(id)

        @r.patch("/sessions/{id}")
        def edit_session(id: int, body: SessionPatch):
            return focus.edit_session(id, body.model_dump(exclude_unset=True))

        @r.delete("/sessions/{id}", status_code=204)
        def delete_session(id: int):
            focus.delete_session(id)

        @r.get("/stats")
        def stats():
            return focus.stats()

        @r.get("/recents")
        def recents():
            return focus.recents()

        @r.put("/settings")
        def settings(body: SettingsIn):
            return focus.set_settings(body.model_dump())

        @r.post("/categories", status_code=201)
        def add_category(body: CategoryIn):
            return focus.add_category(body.model_dump())

        @r.patch("/categories/{id}")
        def edit_category(id: int, body: CategoryPatch):
            return focus.edit_category(id, body.model_dump(exclude_unset=True))


def create(ctx):
    return Module(ctx)
