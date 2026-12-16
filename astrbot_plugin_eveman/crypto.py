"""本地 Token 加密存储：优先 Fernet，缺少依赖时退化为可识别的 Base64 混淆。"""

from __future__ import annotations

import base64
from pathlib import Path

try:
    from astrbot.api.util import get_astrbot_data_path
except ImportError:  # pragma: no cover
    from astrbot.core.utils.astrbot_path import get_astrbot_data_path

PREFIX_ENC = "enc:"
PREFIX_OBF = "obf:"


def _key_file() -> Path:
    path = Path(get_astrbot_data_path()) / "plugin_data" / "astrbot_plugin_eveman"
    path.mkdir(parents=True, exist_ok=True)
    return path / "secret.key"


def _fernet():
    try:
        from cryptography.fernet import Fernet
    except ImportError:
        return None
    key_file = _key_file()
    if key_file.exists():
        key = key_file.read_bytes()
    else:
        key = Fernet.generate_key()
        key_file.write_bytes(key)
    return Fernet(key)


def encrypt_token(token: str) -> str:
    if not token:
        return token
    cipher = _fernet()
    if cipher is not None:
        return PREFIX_ENC + cipher.encrypt(token.encode("utf-8")).decode("ascii")
    return PREFIX_OBF + base64.b64encode(token.encode("utf-8")).decode("ascii")


def decrypt_token(value: str) -> str:
    if not value:
        return value
    if value.startswith(PREFIX_ENC):
        cipher = _fernet()
        if cipher is not None:
            try:
                return cipher.decrypt(value[len(PREFIX_ENC):].encode("ascii")).decode("utf-8")
            except Exception:
                return ""
        return ""
    if value.startswith(PREFIX_OBF):
        try:
            return base64.b64decode(value[len(PREFIX_OBF):].encode("ascii")).decode("utf-8")
        except Exception:
            return ""
    return value
