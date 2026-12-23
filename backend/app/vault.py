"""
Encryption at rest for the identified fields of the record store.

The district service keeps each patient record and referral as the device's
own JSON, beside a few projection columns. With NALAMMESH_RECORD_KEY set, the
JSON and the columns that name or describe a person (name, referral reason,
clinical summary) are stored encrypted (Fernet: AES-128-CBC with an HMAC-SHA256
tag), so a copied database file, a backup or a database-level read does not
give up the records without the key as well. The columns the service filters
and sorts on (ids, facility, priority, times) stay readable; they do not name
anyone.

  NALAMMESH_RECORD_KEY            the current Fernet key. It encrypts every
                                  value written from now on. (Several keys
                                  separated by commas still work: the first
                                  encrypts and the rest only decrypt.) Generate
                                  one with `python3 scripts/seal_records.py --new-key`.
  NALAMMESH_RECORD_KEY_PREVIOUS   optional: the key or keys (comma-separated)
                                  this service used before. They are used only
                                  to DECRYPT; nothing is ever written under them.

Rotating the key: set the new key as NALAMMESH_RECORD_KEY and the old one as
NALAMMESH_RECORD_KEY_PREVIOUS, restart the service, run
`python3 scripts/seal_records.py` (it re-encrypts every row under the new key;
`--check` counts what is still under an old one), then unset the previous key.
This is cryptography's MultiFernet: the newest key encrypts, every key decrypts.

Rows written before a key was set are plain text and are still read; the same
script encrypts them in place. A sealed value starts with "enc:v1:", which no
JSON document and no name does.

What this does not do: it does not protect a running service whose host is
compromised (the key is in its environment), and it is not a substitute for
disk encryption and access control on the database host.
"""

import os
from typing import Optional

# Imported for its side effect: backend/.env is loaded before the reads below.
from . import env  # noqa: F401

PREFIX = "enc:v1:"

CURRENT_VAR = "NALAMMESH_RECORD_KEY"
PREVIOUS_VAR = "NALAMMESH_RECORD_KEY_PREVIOUS"

# (raw current, raw previous) -> (MultiFernet, primary Fernet, every Fernet in order)
_cached: tuple[tuple[str, str], object] = (("", ""), None)


class RecordKeyError(RuntimeError):
    """A sealed value cannot be read: no key is configured, or none of them fits."""


def _raw_keys() -> tuple[str, str]:
    return (os.environ.get(CURRENT_VAR, "").strip(), os.environ.get(PREVIOUS_VAR, "").strip())


def _parse(variable: str, raw: str) -> list:
    """Each comma-separated entry of `raw` as a Fernet; a bad entry is named by position, never echoed."""
    from cryptography.fernet import Fernet

    keys = []
    entries = [k.strip() for k in raw.split(",") if k.strip()]
    for position, entry in enumerate(entries, start=1):
        try:
            keys.append(Fernet(entry.encode()))
        except (ValueError, TypeError) as exc:
            where = f"entry {position} of {len(entries)} in {variable}" if len(entries) > 1 else variable
            raise RecordKeyError(
                f"{where} is not a Fernet key (32 random bytes, url-safe base64). "
                "Generate one with: python3 scripts/seal_records.py --new-key"
            ) from exc
    return keys


def _keyring():
    """(MultiFernet, primary Fernet, all Fernets current-first), or None when no key is set."""
    global _cached
    raw = _raw_keys()
    if _cached[0] == raw:
        return _cached[1]
    current_raw, previous_raw = raw
    if not current_raw and not previous_raw:
        _cached = (raw, None)
        return None
    current = _parse(CURRENT_VAR, current_raw)
    previous = _parse(PREVIOUS_VAR, previous_raw)
    if current_raw and not current:
        # e.g. NALAMMESH_RECORD_KEY="," — set, but holding no key at all.
        raise RecordKeyError(f"{CURRENT_VAR} is set but holds no key. "
                             "Generate one with: python3 scripts/seal_records.py --new-key")
    if not current:
        # Without this, writes would quietly go to plain text while an operator
        # believes a rotation is under way.
        raise RecordKeyError(
            f"{PREVIOUS_VAR} is set but {CURRENT_VAR} is not. Previous keys only decrypt; "
            f"set the current key as {CURRENT_VAR}."
        )
    from cryptography.fernet import MultiFernet

    every = current + previous
    ring = (MultiFernet(every), current[0], every)
    _cached = (raw, ring)
    return ring


def _fernet():
    """The configured keys as a MultiFernet (first current key encrypts), or None when no key is set."""
    ring = _keyring()
    return ring[0] if ring else None


def key_problems() -> list[str]:
    """What is wrong with the configured keys (empty when nothing is, or when none is set) — for startup checks."""
    try:
        _keyring()
    except RecordKeyError as exc:
        return [str(exc)]
    return []


def configured() -> bool:
    """Whether records written from now on are encrypted."""
    return _fernet() is not None


def is_sealed(value: Optional[str]) -> bool:
    return isinstance(value, str) and value.startswith(PREFIX)


def seal(value: Optional[str]) -> Optional[str]:
    """
    `value` (plain text from a caller) encrypted under the first key; unchanged
    when no key is set.

    Text that already looks sealed is refused rather than passed through: it
    would be stored as it came and then fail to decrypt for every reader, which
    is a way for one upload to break a whole listing.
    """
    if value is None:
        return None
    if is_sealed(value):
        raise ValueError(f'text beginning "{PREFIX}" cannot be stored')
    fernet = _fernet()
    if fernet is None:
        return value
    return PREFIX + fernet.encrypt(value.encode()).decode()


def unseal(value: Optional[str]) -> Optional[str]:
    """The plain text of a stored value: decrypted if it was sealed, as it is otherwise."""
    if value is None or not is_sealed(value):
        return value
    fernet = _fernet()
    if fernet is None:
        raise RecordKeyError(f"This record is encrypted and {CURRENT_VAR} is not set")
    from cryptography.fernet import InvalidToken

    try:
        return fernet.decrypt(value[len(PREFIX):].encode()).decode()
    except InvalidToken as exc:
        raise RecordKeyError(
            f"This record was encrypted under a key that is in neither {CURRENT_VAR} nor {PREVIOUS_VAR}"
        ) from exc


def key_of(value: Optional[str]) -> Optional[str]:
    """
    Which configured key opens a stored value:
      None          the value is None
      "plain"       not sealed
      "current"     sealed under the key that encrypts now
      "previous"    sealed under an older key (NALAMMESH_RECORD_KEY_PREVIOUS, or a
                    later entry of NALAMMESH_RECORD_KEY) — still readable, due a reseal
      "unreadable"  sealed, and no configured key opens it (or no key is configured)
    """
    if value is None:
        return None
    if not is_sealed(value):
        return "plain"
    ring = _keyring()
    if ring is None:
        return "unreadable"
    from cryptography.fernet import InvalidToken

    _, primary, every = ring
    token = value[len(PREFIX):].encode()
    try:
        primary.decrypt(token)
        return "current"
    except InvalidToken:
        pass
    for fernet in every[1:]:
        try:
            fernet.decrypt(token)
            return "previous"
        except InvalidToken:
            continue
    return "unreadable"


def reseal(value: Optional[str]) -> Optional[str]:
    """
    `value` under the current key, whatever it was stored as — for rotation.
    Plain text is sealed; a value sealed under any configured key is re-encrypted
    (MultiFernet.rotate); a value no configured key opens raises RecordKeyError.
    Unchanged when no key is set.
    """
    if value is None:
        return None
    fernet = _fernet()
    if fernet is None:
        return value
    if not is_sealed(value):
        return seal(value)
    from cryptography.fernet import InvalidToken

    try:
        return PREFIX + fernet.rotate(value[len(PREFIX):].encode()).decode()
    except InvalidToken as exc:
        raise RecordKeyError(
            f"This record was encrypted under a key that is in neither {CURRENT_VAR} nor {PREVIOUS_VAR}"
        ) from exc
