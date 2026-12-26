"""Anki's engine does everything needed without Qt."""
import sys

import pytest
from anki.collection import DeckIdLimit, ExportAnkiPackageOptions, ImportAnkiPackageOptions, ImportAnkiPackageRequest
from anki.errors import UndoEmpty
from anki.scheduler.v3 import CardAnswer

from .conftest import open_collection, png

AGAIN, HARD, GOOD, EASY = CardAnswer.AGAIN, CardAnswer.HARD, CardAnswer.GOOD, CardAnswer.EASY
BASIC, REVERSED, CLOZE, OCCLUSION = 1, 2, 5, 6


def kind(col, stock):
    return next(m for m in col.models.all() if m.get("originalStockKind") == stock)


def add(col, stock, *fields, deck=1):
    note = col.new_note(kind(col, stock))
    note.fields[:len(fields)] = fields
    col.add_note(note, deck)
    return note


def answer(col, rating):
    top = col.sched.get_queued_cards().cards[0]
    card = col.get_card(top.card.id)
    card.start_timer()
    col.sched.answer_card(col.sched.build_answer(card=card, states=top.states, rating=rating))
    return top.card.id


def test_no_qt(col):
    assert not [m for m in sys.modules if m.startswith(("aqt", "PyQt", "PySide"))]


def test_notes_make_the_expected_cards(col):
    assert len(add(col, BASIC, "a", "b").cards()) == 1
    assert len(add(col, REVERSED, "c", "d").cards()) == 2
    assert len(add(col, CLOZE, "{{c1::x}} et {{c2::y}}").cards()) == 2


@pytest.mark.parametrize("rating, queue", [(AGAIN, 1), (HARD, 1), (GOOD, 1), (EASY, 2)])
def test_four_ratings_and_undo(col, rating, queue):
    add(col, BASIC, "a", "b")
    cid = answer(col, rating)
    assert (col.get_card(cid).queue, col.get_card(cid).reps) == (queue, 1)
    assert col.get_card(cid).memory_state is not None  # FSRS actif
    col.undo()
    assert (col.get_card(cid).queue, col.get_card(cid).reps) == (0, 0)
    assert col.sched.get_queued_cards().cards[0].card.id == cid


def test_undo_with_nothing_to_undo(col):
    with pytest.raises(UndoEmpty):
        col.undo()


def test_bury_suspend_flag(col):
    a, b, c = (add(col, BASIC, x).cards()[0].id for x in "abc")
    col.sched.bury_cards([a])
    col.sched.suspend_cards([b])
    col.set_user_flag_for_cards(3, [c])
    assert [q.card.id for q in col.sched.get_queued_cards(fetch_limit=9).cards] == [c]
    assert list(col.find_cards("flag:3")) == [c]
    col.sched.unbury_deck(1)
    col.sched.unsuspend_cards([b])
    assert col.sched.get_queued_cards().new_count == 3


def test_filtered_deck_gives_cards_back(col):
    home = col.decks.id("Algèbre")
    cid = add(col, BASIC, "a", "b", deck=home).cards()[0].id
    deck = col.sched.get_or_create_filtered_deck(0)
    deck.name = "Examen"
    del deck.config.search_terms[1:]
    deck.config.search_terms[0].search = "deck:Algèbre"
    did = col.sched.add_or_update_filtered_deck(deck).id
    assert (col.get_card(cid).did, col.get_card(cid).odid) == (did, home)
    col.sched.empty_filtered_deck(did)
    assert (col.get_card(cid).did, col.get_card(cid).odid) == (home, 0)
    col.sched.rebuild_filtered_deck(did)
    assert col.get_card(cid).did == did
    col.decks.remove([did])
    assert col.get_card(cid).did == home


def test_image_occlusion(col):
    col.add_image_occlusion_notetype()
    name = col.media.write_data("cellule.png", png())
    note = add(col, OCCLUSION, "{{c1::image-occlusion:rect:left=.1:top=.2:width=.3:height=.1:oi=1}}<br>"
                               "{{c2::image-occlusion:rect:left=.5:top=.2:width=.3:height=.1:oi=1}}<br>",
               f'<img src="{name}">')
    assert len(note.cards()) == 2
    read = col.get_image_occlusion_note(note.id).note
    assert (read.image_file_name, read.occlude_inactive, len(read.occlusions)) == (name, True, 2)


def test_apkg_round_trip_keeps_scheduling_and_media(col, tmp_path):
    did = col.decks.id("Bio")
    name = col.media.write_data("cellule.png", png())
    add(col, BASIC, f'<img src="{name}">', "b", deck=did)
    col.decks.set_current(did)
    cid = answer(col, EASY)
    before = col.get_card(cid)
    out = str(tmp_path / "bio.apkg")
    assert col.export_anki_package(
        out_path=out, limit=DeckIdLimit(did),
        options=ExportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True, with_media=True)) == 1

    other = open_collection(tmp_path / "autre.anki2")
    try:
        log = other.import_anki_package(ImportAnkiPackageRequest(
            package_path=out, options=ImportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True))).log
        assert len(log.new) == 1
        after = other.get_card(other.find_cards("")[0])
        assert (after.ivl, after.reps, after.queue, after.type) == (before.ivl, before.reps, before.queue, before.type)
        assert after.memory_state == before.memory_state
        assert other.db.scalar("select count() from revlog") == 1
        assert other.media.have(name) and other.decks.id_for_name("Bio")
    finally:
        other.close()
