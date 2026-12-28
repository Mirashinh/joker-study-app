# Joker Study

Joker Study uses on-device AI to answer questions about PDFs with page citations, find relevant passages,
and suggest flashcards from notes or PDFs.

The macOS workspace combines a focus timer, Anki-compatible decks, a PDF reader, and structured notes.
Study data is stored under your macOS account.

![Focus timer in the Joker Study desktop app](docs/images/focus.jpg)

[Download for Apple silicon Macs](https://github.com/Mirashinh/joker-study-app/releases/latest/download/Joker-Study-macOS-arm64.dmg) ·
[Module architecture](docs/modules.md)

## Study workflows

| Module | Capabilities |
| --- | --- |
| Focus | Configurable study and break intervals, pause and overtime, retrospective notes, and statistics. |
| Cards | Anki's scheduling engine with FSRS, cloze and image occlusion, filtered decks, and package import and export. |
| Library | PDF reading, highlights, local OCR, full-text and semantic search, and answers with links to cited pages. |
| Notes | Block editing, equations, backlinks, revision history, Markdown import, and database views for tables, boards, calendars, galleries, lists, and timelines. |

| Flashcards | Notes |
| --- | --- |
| ![Flashcard deck interface](docs/images/cards.jpg) | ![Block-based notes interface](docs/images/notes.jpg) |

The source version supports one-way relations between database rows, numeric rollups, and arithmetic
formulas such as `[Hours] * [Rate]`. Native PDF extraction preserves aligned bracketed matrix rows and
recognizable raised or lowered digits. Scanned pages and complex mathematical layouts may still need
verification against the rendered page. During a deck import, Focus, Library, and Notes remain available
while Anki has exclusive use of the card collection.

## Engineering

- **Desktop and web.** A Swift macOS launcher opens the React and TypeScript interface in WebKit. The interface communicates with a local FastAPI server.
- **Data and recovery.** SQLite migrations are owned by each module. Verified backups cover databases and attachments, and restoration takes a backup of the current state before replacing it.
- **Document retrieval.** PDFium extracts text and positions, and Apple Vision reads scanned pages. SQLite FTS5 and local embeddings retrieve passages for cited answers in English and French.
- **Module integration.** Notes and PDFs can suggest flashcards through a shared service. A user reviews the suggestions before they enter a deck.
- **Session isolation.** The launcher grants a private local session, and browser drafts and preferences are scoped to the installation.

[Module contract and development workflow](docs/modules.md)

## Run on Mac

Open the [released DMG](https://github.com/Mirashinh/joker-study-app/releases/latest/download/Joker-Study-macOS-arm64.dmg)
and drag Joker Study into Applications. The release requires an Apple silicon Mac with macOS 14 or later
and includes the local inference models. New installations keep data and backups in
`~/Library/Application Support/Joker Study`.

### Run from source

On a Mac with Python 3.14 and Node.js, clone the repository and run:

```bash
./start.command
```

The source launcher opens a private browser session. To enable local AI in this mode, install
[Ollama](https://ollama.com) and download a chat and embedding model:

```bash
ollama pull qwen3.5:4b
ollama pull qwen3-embedding:0.6b
```

### Build the desktop package

On an Apple silicon Mac with the Xcode command-line tools, Python 3.14, and Node.js, run from the repository root:

```bash
JOKER_PERSONAL_CLIPS=1 desktop/build-macos.sh "$(mktemp -d)" "$PWD/Joker-Study-macOS-arm64.dmg"
```

## Development checks

```bash
python3.14 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/pytest -q

npm --prefix web ci
npm --prefix web run lint
npm --prefix web test
npm --prefix web run build
```

Set `JOKER_SANDBOX` to a temporary directory for manual testing with a separate database.

## Licence

The source code is licensed under [AGPL-3.0-or-later](LICENSE). Libraries, models, fonts, and bundled
media are covered separately. [Third-party notices](THIRD_PARTY_LICENSES.md)
