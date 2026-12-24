"""Pick the backend for this computer."""

from __future__ import annotations

import os
import sys

from .base import BackendError, DesktopBackend


def create_backend() -> DesktopBackend:
    if sys.platform == "win32":
        from .windows import WindowsBackend

        return WindowsBackend()
    if sys.platform.startswith("linux"):
        if not os.environ.get("DISPLAY"):
            if os.environ.get("WAYLAND_DISPLAY"):
                raise BackendError("This is a Wayland session without X11. Sign in with an X11 (Xorg) session to use ASO AI Desktop.")
            raise BackendError("There is no desktop here: DISPLAY is not set.")
        from .x11 import X11Backend

        return X11Backend()
    raise BackendError(f"ASO AI Desktop runs on Windows and on Linux with X11. This system ({sys.platform}) is not supported yet.")


__all__ = ["BackendError", "DesktopBackend", "create_backend"]
