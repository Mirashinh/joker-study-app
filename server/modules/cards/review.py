"""Review: the queue, the answers and undo are Anki's own."""
import time

from anki.collection import Collection
from anki.decks import DeckId
from anki.scheduler.v3 import CardAnswer

from .engine import Problem, clean, forget_history, need_deck
from .render import render

QUEUES = ("new", "learn", "review")


def select(col: Collection, deck_id: int) -> dict:
    deck = need_deck(col, deck_id)
    if col.decks.get_current_id() != deck_id:
        before = col.undo_status()
        col.decks.set_current(DeckId(deck_id))
        # opening a deck is not an action to undo, yet Anki adds it to the history
        if before.undo:
            col.merge_undo_entries(before.last_step)
        else:
            forget_history(col)
    return deck


def undo_name(col: Collection) -> str | None:
    return clean(col.undo_status().undo) or None


def state(col: Collection, deck_id: int) -> dict:
    deck = select(col, deck_id)
    queued = col.sched.get_queued_cards()
    out = {"deck": {"id": deck_id, "name": deck["name"], "filtered": bool(deck["dyn"])},
           "counts": {"new": queued.new_count, "learn": queued.learning_count, "review": queued.review_count},
           "undo": undo_name(col), "card": None, "done": None}
    if not queued.cards:
        info = col.sched.congratulations_info()
        out["done"] = {
            "more_new": info.new_remaining, "more_review": info.review_remaining,
            "buried": info.have_sched_buried or info.have_user_buried,
            "next_learn_secs": info.secs_until_next_learn if info.learn_remaining else None}
        return out
    top = queued.cards[0]
    card = col.get_card(top.card.id)
    out["card"] = {
        **render(col, card), "id": card.id, "note_id": card.nid, "queue": QUEUES[top.queue],
        "intervals": [clean(s) for s in col.sched.describe_next_states(top.states)],
        "flag": card.user_flag(), "marked": card.note().has_tag("marked")}
    return out


def answer(col: Collection, deck_id: int, card_id: int, rating: int, taken_ms: int) -> bool:
    """Returns True if the card was just recognised as too hard (a "leech")."""
    select(col, deck_id)
    queued = col.sched.get_queued_cards().cards
    if not queued or queued[0].card.id != card_id:
        raise Problem("The queue changed in the meantime: your answer was not counted. Here is the current card.", 409)
    states = queued[0].states
    new = (states.again, states.hard, states.good, states.easy)[rating - 1]
    leech = col.sched.state_is_leech(new)
    col.sched.answer_card(CardAnswer(
        card_id=card_id, current_state=states.current, new_state=new, rating=rating - 1,
        answered_at_millis=int(time.time() * 1000), milliseconds_taken=taken_ms))
    return leech
