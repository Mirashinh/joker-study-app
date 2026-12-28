# Joker Study app

A study app that runs entirely on your Mac: a focus timer, spaced-repetition cards, a PDF library with a local AI chat, and notes. No account, no cloud, no tracking.

![Focus session](docs/images/focus.jpg)

| | |
| --- | --- |
| ![Cards](docs/images/cards.jpg) | ![Notes](docs/images/notes.jpg) |

## What it does

- **Focus**: 50/10 sessions with adjustable durations, pauses, overtime, end notes, categories and simple statistics. Silent video loops of Joker and Morgana play by default during study and breaks. Milo and Juno the fox are also available in Focus settings.
- **Cards**: decks, FSRS scheduling, cloze and image occlusion, filtered decks, search, and `.apkg` import and export. It runs on the real [Anki](https://apps.ankiweb.net) engine.
- **Library**: drop in PDFs or whole folders, read, highlight, and search. Scanned pages are read with Apple's offline OCR. Ask questions in English or French: answers cite passages, and a click opens the right page.
- **Notes**: block editor with a `/` menu, nested pages, links and backlinks, equations, history, Markdown import, and databases with table, board, calendar, gallery, list and timeline views.
- **Between modules**: suggest cards from a note or a PDF page. Nothing enters a deck until you accept it.
- **Backups**: automatic, local, verified, and restorable from the app.

## Mac desktop app

Download the personal Apple Silicon build from [Releases](https://github.com/Mirashinh/joker-study-app/releases).
Open the disk image and drag Joker Study into Applications. The app requires macOS 14 or later and includes
the server, the Persona theme, and the local chat and search models. Data and backups are stored in
`~/Library/Application Support/Joker Study`, with Google Drive sync disabled in this edition.

To build the same personal disk image from source on an Apple Silicon Mac, install Python 3.14, Node.js,
and the Xcode command-line tools, then run:

```bash
JOKER_PERSONAL_CLIPS=1 desktop/build-macos.sh "$(mktemp -d)" "$PWD/Joker-Study-1.0.1-Personal-macOS-arm64.dmg"
```

## Running from source

### Requirements

- macOS (the OCR uses Apple's Vision)
- Python 3.14 or later
- Node.js
- [Ollama](https://ollama.com), only for the AI features

### Start

```bash
git clone https://github.com/Mirashinh/joker-study-app.git
cd joker-study-app
./start.command
```

You can also double-click `start.command`. The first launch installs what it needs and opens a private
browser session. To share Joker Study with a friend, give them the app or source so they can run it under
their own macOS account. Each account has its own data and backups.

### Local AI (optional)

```bash
ollama pull qwen3.5:4b
ollama pull qwen3-embedding:0.6b
```

The first model answers questions and suggests cards. The second finds passages by meaning, including French questions about an English course. Any other chat model installed in Ollama also works. Small models make mistakes, especially in maths: check the cited page.

## Data when running from source

New installations store data and backups in `~/Library/Application Support/Joker Study`. An existing
checkout's `data/` and local backups in `~/Documents/Joker Study Backups` are still used by its owner.
Automatic backups stay local. The app serves data only to the session opened by the launcher. Browser
drafts and preferences are scoped to that installation. Existing saved notes are still in the database.
Browser drafts left unsaved by an earlier version are no longer restored automatically.

Put your own pictures or videos in `~/Library/Application Support/Joker Study/Theme`. The default Persona
pictures and Focus videos are included in the repository.

## Development

The server is FastAPI and SQLite, the interface is React and TypeScript. Each module lives in its own folder and never imports another one: [docs/modules.md](docs/modules.md) explains the contract.

```bash
.venv/bin/pip install -r requirements-dev.txt
```

```bash
.venv/bin/pytest -q && npm --prefix web run lint && npm --prefix web test && npm --prefix web run build
```

Set `JOKER_SANDBOX` to a temporary folder when trying things out, so that your real data is never touched.

## Known limits

- Relations, rollups and formulas are not available in databases yet.
- Matrices and some formulas are badly extracted from PDFs. The original page is always visible.
- Large deck imports block the app while they run.

## Licence

Copyright (C) 2026 Mirashinh

This program is free software: you can redistribute it and modify it under the terms of the GNU Affero General Public
License, version 3 or later. It comes without any warranty. See [LICENSE](LICENSE) for the full text.

In short: you may use, change and share it, including commercially. If you distribute it, or let people use a modified
version over a network, you must give them its source code under the same licence.

The licence covers the code and the original artwork (Milo, Juno, Pip and their scenes). The libraries and fonts have
their own licences, listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

This is an independent project. It is not affiliated with or endorsed by Anki, Obsidian, Ollama, Apple or Google, whose
names belong to their owners.
