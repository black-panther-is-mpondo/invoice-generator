"""Portable, descriptive filenames for generated PDF documents."""

from __future__ import annotations

import re
import unicodedata

WINDOWS_RESERVED_FILENAMES = frozenset(
    {
        "CON",
        "PRN",
        "AUX",
        "NUL",
        *(f"COM{number}" for number in range(1, 10)),
        *(f"LPT{number}" for number in range(1, 10)),
    }
)
_MAX_FILENAME_LENGTH = 240


def pdf_filename(document_number: str, customer_name: str | None = None) -> str:
    """Build a Windows-safe PDF filename with the document number as its identifier."""
    safe_number = _safe_document_number(document_number)
    if customer_name is None:
        return f"{safe_number}.pdf"

    suffix_limit = _MAX_FILENAME_LENGTH - len(safe_number) - len("_.pdf")
    if suffix_limit < 1:
        raise ValueError(
            "Document number is too long for a Windows-compatible filename."
        )
    safe_customer = _safe_customer_name(customer_name, suffix_limit)
    return f"{safe_number}_{safe_customer}.pdf"


def _safe_document_number(value: str) -> str:
    safe_value = _slug(value, fallback="")
    if not safe_value:
        raise ValueError("Document number cannot produce an empty filename.")
    if safe_value.split(".", maxsplit=1)[0].upper() in WINDOWS_RESERVED_FILENAMES:
        raise ValueError("Document number cannot use a Windows-reserved filename.")
    return safe_value[: _MAX_FILENAME_LENGTH - len(".pdf")].rstrip(". ")


def _safe_customer_name(value: str, maximum_length: int) -> str:
    safe_value = _slug(value, fallback="customer")
    title_cased = "-".join(
        word[:1].upper() + word[1:] for word in safe_value.split("-")
    )
    return title_cased[:maximum_length].rstrip(". ") or "customer"


def _slug(value: str, *, fallback: str) -> str:
    normalised = unicodedata.normalize("NFKD", value)
    ascii_value = normalised.encode("ascii", "ignore").decode("ascii")
    safe_value = re.sub(r"[<>:\"/\\|?*\x00-\x1f]+", "-", ascii_value)
    safe_value = re.sub(r"\s+", "-", safe_value)
    safe_value = re.sub(r"-+", "-", safe_value)
    return safe_value.strip(". -") or fallback
