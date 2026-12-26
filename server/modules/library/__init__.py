"""Library module: PDFs, reading, search and chat over documents."""
from .routes import Module


def create(ctx):
    return Module(ctx)
