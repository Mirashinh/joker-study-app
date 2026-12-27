"""Include the application source and installed dependency notices in the disk image."""

import importlib.metadata
import shutil
import subprocess
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

archive = Path(sys.argv[1])
notices = Path(sys.argv[2])
roots = [
    ".gitignore", "LICENSE", "README.md", "THIRD_PARTY_LICENSES.md",
    "requirements.txt", "requirements-dev.txt", "pytest.ini", "start.command",
    "desktop", "server", "tests", "web", "theme/README.md", "docs/modules.md", "docs/images",
]
listed = subprocess.check_output(
    ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", *roots]
).decode().split("\0")
with ZipFile(archive, "w", compression=ZIP_DEFLATED) as package:
    for path in sorted({Path(name) for name in listed if name}):
        if path.is_file():
            package.write(path, Path("Joker Study Source") / path)

for distribution in importlib.metadata.distributions():
    for file in distribution.files or ():
        if ".dist-info" not in str(file) or not any(
            word in file.name.lower() for word in ("license", "licence", "notice", "copying")
        ):
            continue
        directory = notices / distribution.metadata["Name"]
        directory.mkdir(exist_ok=True)
        shutil.copyfile(distribution.locate_file(file), directory / file.name)
