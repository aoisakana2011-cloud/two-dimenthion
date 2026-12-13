"""novelkit - Python API/CLI for TDS novel scripts.

Spec: docs/novelkit-api.md
"""

__version__ = "0.1.0"

from .loader import LoadError, load
from . import text

__all__ = ["LoadError", "load", "text", "__version__"]
