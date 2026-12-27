# Third-party licences

Joker Study app is under the [AGPL-3.0-or-later](LICENSE). It relies on the projects below. None of them is copied
into this repository: `start.command` installs them from PyPI and npm, each with its own licence text.

## Server (Python)

| Project | Used for | Licence |
| --- | --- | --- |
| [Anki](https://github.com/ankitects/anki) | Card engine and scheduling | AGPL-3.0-or-later |
| [FastAPI](https://github.com/fastapi/fastapi) | Web server | MIT |
| [Uvicorn](https://github.com/encode/uvicorn) | Web server | BSD-3-Clause |
| [python-multipart](https://github.com/Kludex/python-multipart) | File uploads | Apache-2.0 |
| [pypdfium2](https://github.com/pypdfium2-team/pypdfium2) | Reading PDFs | Apache-2.0 and BSD-3-Clause |
| [ocrmac](https://github.com/straussmaximilian/ocrmac) | Access to Apple's OCR | MIT |
| [NumPy](https://github.com/numpy/numpy) | Search by meaning | BSD-3-Clause and others |

## Interface (JavaScript)

| Project | Used for | Licence |
| --- | --- | --- |
| [React](https://github.com/facebook/react) | Interface | MIT |
| [BlockNote](https://github.com/TypeCellOS/BlockNote) | Notes editor | MPL-2.0 |
| [Mantine](https://github.com/mantinedev/mantine) | Editor components | MIT |
| [dnd kit](https://github.com/clauderic/dnd-kit) | Drag and drop | MIT |
| [PDF.js](https://github.com/mozilla/pdf.js) | Displaying PDFs | Apache-2.0 |
| [KaTeX](https://github.com/KaTeX/KaTeX) | Formulas | MIT |

## Fonts

Anton, Archivo Black, Abril Fatface, Barlow and Barlow Condensed, packaged by [Fontsource](https://fontsource.org),
are under the [SIL Open Font License 1.1](https://openfontlicense.org).

## Not included

AI models are downloaded separately with Ollama and have their own licences. Pictures, videos, decks and documents
that you add yourself stay under the rights of their owners, and are not covered by this project's licence.
