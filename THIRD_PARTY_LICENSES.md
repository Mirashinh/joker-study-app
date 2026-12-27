# Third-party licences

Joker Study app is under the [AGPL-3.0-or-later](LICENSE). When running from source, `start.command` installs
dependencies from PyPI and npm. The Mac desktop package includes the dependencies it needs to run.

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

## Mac desktop app

| Project | Used for | Licence |
| --- | --- | --- |
| [llama.cpp](https://github.com/ggml-org/llama.cpp/tree/b13735) | Local inference | MIT |
| [Qwen2.5-0.5B-Instruct](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF) | PDF chat | Apache-2.0 |
| [Qwen3-Embedding-0.6B](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF) | Semantic retrieval | Apache-2.0 |
| [PyInstaller](https://www.pyinstaller.org/) | Python runtime bundling | GPL-2.0-or-later with bootloader exception |

The build script downloads specific versions and verifies the checksums of the model weights and inference engine.
The Persona media in the personal edition and any media you add are outside the licence for the app's code and original artwork.
