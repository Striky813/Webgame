"""游戏插件加载器。

按约定从 `backend/games/<slug>/plugin.py` 导入 `Plugin` 类并实例化。
插件加载失败只影响该游戏，不影响平台启动。
"""

from __future__ import annotations

import importlib.util
import logging
import sys
from pathlib import Path

from app.games.plugin import GamePlugin

logger = logging.getLogger("app.games.loader")


def load_plugin(game_dir: Path) -> GamePlugin | None:
    plugin_file = game_dir / "plugin.py"
    if not plugin_file.is_file():
        return None

    slug = game_dir.name
    module_name = f"game_plugin_{slug}"
    spec = importlib.util.spec_from_file_location(module_name, plugin_file)
    if spec is None or spec.loader is None:
        raise ImportError(f"无法加载 {plugin_file}")

    module = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = module
    try:
        spec.loader.exec_module(module)
    except Exception:
        sys.modules.pop(module_name, None)
        raise

    plugin_cls = getattr(module, "Plugin", None)
    if plugin_cls is None:
        raise ValueError(f"{plugin_file} 缺少 Plugin 类")
    plugin = plugin_cls()
    if not isinstance(plugin, GamePlugin):
        raise TypeError(f"{plugin_file} 的 Plugin 必须继承 GamePlugin")
    return plugin
