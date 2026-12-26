"""Decks, filtered decks, options and statistics."""
from anki.collection import Collection, SearchNode
from anki.decks import DeckId, UpdateDeckConfigs

from .engine import DEFAULT_DECK, Problem, clean, need_deck


def tree(col: Collection, subjects: dict[int, int]) -> list[dict]:
    def show(node, prefix: str) -> dict:
        full = f"{prefix}::{node.name}" if prefix else node.name
        return {"id": node.deck_id, "name": node.name, "full_name": full, "new": node.new_count,
                "learn": node.learn_count, "review": node.review_count, "total": node.total_including_children,
                "filtered": node.filtered, "subject_id": subjects.get(node.deck_id),
                "children": [show(c, full) for c in node.children]}
    found = [show(c, "") for c in col.sched.deck_due_tree().children]
    # like Anki: the default deck is hidden when it is empty and others exist
    return [d for d in found if len(found) == 1 or d["id"] != DEFAULT_DECK or d["total"] or d["children"]]


def _name(name: str) -> str:
    parts = [p.strip() for p in name.split("::")]
    if not all(parts):
        raise Problem("Give the deck a name. “::” separates a deck from its subdeck.")
    return "::".join(parts)


def create(col: Collection, name: str) -> int:
    name = _name(name)
    if col.decks.id_for_name(name):
        raise Problem("A deck already has this name.", 409)
    return col.decks.add_normal_deck_with_name(name).id


def rename(col: Collection, deck_id: int, name: str):
    need_deck(col, deck_id)
    name = _name(name)
    if col.decks.id_for_name(name) not in (None, deck_id):
        raise Problem("A deck already has this name.", 409)
    col.decks.rename(DeckId(deck_id), name)


def in_deck(col: Collection, deck_id: int | None) -> str:
    """Anki search limited to a deck and its subdecks."""
    return col.build_search_string(SearchNode(deck=need_deck(col, deck_id)["name"])) if deck_id else ""


# --- filtered decks

def show_filtered(col: Collection, deck_id: int) -> dict:
    if deck_id and not need_deck(col, deck_id)["dyn"]:
        raise Problem("This is not a filtered deck.")
    deck = col.sched.get_or_create_filtered_deck(DeckId(deck_id))
    term = deck.config.search_terms[0]
    return {"id": deck.id, "name": deck.name if deck_id else "", "search": term.search if deck_id else "is:due",
            "limit": term.limit, "order": term.order, "reschedule": deck.config.reschedule,
            "orders": [clean(o) for o in col.sched.filtered_deck_order_labels()]}


def save_filtered(col: Collection, deck_id: int, name: str, search: str, limit: int, order: int, reschedule: bool) -> int:
    if deck_id and not need_deck(col, deck_id)["dyn"]:
        raise Problem("This is not a filtered deck.")
    deck = col.sched.get_or_create_filtered_deck(DeckId(deck_id))
    name = _name(name)
    if col.decks.id_for_name(name) not in (None, deck_id or None):
        raise Problem("A deck already has this name.", 409)
    if not 0 <= order < len(col.sched.filtered_deck_order_labels()):
        raise Problem("Unknown order.")
    deck.name, deck.config.reschedule = name, reschedule
    # a second search term, coming from Anki, is kept when the first one is edited
    del deck.config.search_terms[1 if not deck_id else len(deck.config.search_terms):]
    term = deck.config.search_terms[0]
    term.search, term.limit, term.order = search, limit, order
    return col.sched.add_or_update_filtered_deck(deck).id


# --- options

def _config(col: Collection, deck_id: int):
    if need_deck(col, deck_id)["dyn"]:
        raise Problem("A filtered deck has no such options: its cards keep those of their original deck.")
    state = col.decks.get_deck_configs_for_update(DeckId(deck_id))
    extra = next(c for c in state.all_config if c.config.id == state.current_deck.config_id)
    return state, extra


def _steps(steps) -> str:
    """Minutes to Anki's notation: 1m 10m 2h 1d."""
    def one(m: float) -> str:
        for unit, size in (("d", 1440), ("h", 60), ("m", 1)):
            if m >= size and m % size == 0:
                return f"{int(m // size)}{unit}"
        return f"{round(m * 60)}s"
    return " ".join(map(one, steps))


def parse_steps(text: str) -> list[float]:
    sizes = {"s": 1 / 60, "m": 1, "h": 60, "d": 1440, "j": 1440}
    out = []
    for part in text.split():
        number, unit = (part[:-1], part[-1].lower()) if part[-1].lower() in sizes else (part, "m")
        try:
            value = float(number.replace(",", ".")) * sizes[unit]
        except ValueError:
            value = 0
        if not 0 < value < 1440 * 365:
            raise Problem(f"Step “{part}” not understood. Example: 1m 10m 1d.")
        out.append(value)
    return out


def show_options(col: Collection, deck_id: int) -> dict:
    _, extra = _config(col, deck_id)
    c = extra.config.config
    return {"preset": clean(extra.config.name), "used_by": extra.use_count, "new_per_day": c.new_per_day,
            "reviews_per_day": c.reviews_per_day, "desired_retention": round(c.desired_retention, 2),
            "learn_steps": _steps(c.learn_steps), "relearn_steps": _steps(c.relearn_steps)}


def save_options(col: Collection, deck_id: int, o):
    state, extra = _config(col, deck_id)
    preset = extra.config
    if o.only_this_deck and extra.use_count > 1:
        preset.id, preset.name = 0, need_deck(col, deck_id)["name"]
    c = preset.config
    c.new_per_day, c.reviews_per_day, c.desired_retention = o.new_per_day, o.reviews_per_day, o.desired_retention
    del c.learn_steps[:], c.relearn_steps[:]
    c.learn_steps.extend(parse_steps(o.learn_steps))
    c.relearn_steps.extend(parse_steps(o.relearn_steps))
    col.decks.update_deck_configs(UpdateDeckConfigs(
        target_deck_id=deck_id, configs=[preset], limits=state.current_deck.limits, fsrs=True,
        card_state_customizer=state.card_state_customizer, fsrs_health_check=state.fsrs_health_check,
        new_cards_ignore_review_limit=state.new_cards_ignore_review_limit,
        apply_all_parent_limits=state.apply_all_parent_limits))


# --- statistics

def stats(col: Collection, deck_id: int | None, days: int) -> dict:
    g = col._backend.graphs(search=in_deck(col, deck_id), days=days)
    due, counts = g.future_due.future_due, g.reviews.count
    c = g.card_counts.including_inactive

    def kept(t) -> dict:
        return {"passed": t.young_passed + t.mature_passed, "failed": t.young_failed + t.mature_failed}
    return {
        "days": days,
        "overdue": sum(n for day, n in due.items() if day < 0),
        "due": [due.get(day, 0) for day in range(days)],
        "reviews": [{"day": -day, "learn": counts[-day].learn + counts[-day].relearn,
                     "review": counts[-day].young + counts[-day].mature + counts[-day].filtered}
                    if -day in counts else {"day": -day, "learn": 0, "review": 0} for day in reversed(range(days))],
        "retention": {k: kept(getattr(g.true_retention, k)) for k in ("today", "week", "month", "year")},
        "cards": {"new": c.newCards, "learn": c.learn + c.relearn, "young": c.young, "mature": c.mature,
                  "suspended": c.suspended, "buried": c.buried},
    }
