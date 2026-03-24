#!/usr/bin/env python3
"""
extract_lexicons.py — One-time extraction of sentiment word lists from course PDFs.

Extracts all word-list tokens from:
  - "Positive word.pdf"  → lexicons/positive_words.txt
  - "Negative words.pdf" → lexicons/negative_words.txt

Both PDFs are Chrome/Skia Print-to-PDF outputs with identical glyph encoding:
  ToUnicode CMap: glyph IDs 0x0044–0x005D → Unicode 'a'–'z'
  Text stored as hex-encoded glyph IDs: <0044004500510052...> Tj

The extractor uses only the standard library (zlib, re, os) — no external dependencies.

Key design decisions:
  - Only the FIRST CMap per PDF is used (the word-list font's ToUnicode map).
    Each PDF contains two CMaps: one for the word-list font and one for the
    browser UI font (URL bar, headers). Merging both causes character collisions.
  - Tokens are filtered to match ^[a-z][a-z\\-]*$ with length ≥ 2.
  - Output is sorted and deduplicated.

Usage:
  python3 extract_lexicons.py

Output files (created/overwritten):
  lexicons/positive_words.txt  — one word per line, sorted
  lexicons/negative_words.txt  — one word per line, sorted
"""

import os
import re
import zlib

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
LEXICONS_DIR = os.path.join(SCRIPT_DIR, "lexicons")

POSITIVE_PDF = os.path.join(SCRIPT_DIR, "Positive word.pdf")
NEGATIVE_PDF = os.path.join(SCRIPT_DIR, "Negative words.pdf")
POSITIVE_OUT = os.path.join(LEXICONS_DIR, "positive_words.txt")
NEGATIVE_OUT = os.path.join(LEXICONS_DIR, "negative_words.txt")


def extract_words_from_pdf(filepath):
    """
    Extract sorted unique word-list tokens from a Chrome/Skia PDF.

    Algorithm:
    1. Read raw PDF bytes.
    2. Find all zlib-compressed streams (stream...endstream blocks).
    3. For each decompressed stream, look for a ToUnicode CMap containing
       both 'beginbfrange' and 'beginbfchar' sections (the word-list font map).
    4. Parse bfchar entries (<glyph_hex> <unicode_hex>) and bfrange entries
       (<start_hex> <end_hex> <base_hex>) to build a glyph-to-character map.
    5. Stop after the FIRST matching CMap (word-list font only).
    6. For every stream, extract hex strings from '<hexdata> Tj' operators,
       decode them using the glyph map, and collect word-like tokens.
    7. Filter: ^[a-z][a-z\\-]*$ with len >= 2. Return sorted unique list.
    """
    with open(filepath, "rb") as f:
        content = f.read()

    # ── Step 1: Build glyph map from first matching CMap ────────────────────────
    glyph_map = {}
    streams = re.findall(b"stream\r?\n(.*?)\r?\nendstream", content, re.DOTALL)

    for stream in streams:
        try:
            data = zlib.decompress(stream)
            text = data.decode("latin-1", errors="replace")
        except Exception:
            continue

        if "beginbfrange" not in text or "beginbfchar" not in text:
            continue

        # Parse bfchar: <glyph_hex> <unicode_hex>
        for glyph_h, uni_h in re.findall(
            r"<([0-9A-Fa-f]+)>\s+<([0-9A-Fa-f]+)>", text
        ):
            if len(glyph_h) <= 4 and len(uni_h) <= 4:
                glyph_map[int(glyph_h, 16)] = chr(int(uni_h, 16))

        # Parse bfrange: <start_hex> <end_hex> <base_unicode_hex>
        for s_h, e_h, b_h in re.findall(
            r"<([0-9A-Fa-f]+)>\s+<([0-9A-Fa-f]+)>\s+<([0-9A-Fa-f]+)>", text
        ):
            s, e, b = int(s_h, 16), int(e_h, 16), int(b_h, 16)
            for offset in range(e - s + 1):
                glyph_map[s + offset] = chr(b + offset)

        break  # Use only the first matching CMap (word-list font)

    if not glyph_map:
        print(f"  WARNING: No CMap found in {os.path.basename(filepath)}")
        return []

    # ── Step 2: Decode word tokens from content streams ─────────────────────────
    words = []
    for stream in streams:
        try:
            data = zlib.decompress(stream)
            text = data.decode("latin-1", errors="replace")
        except Exception:
            continue

        # Match hex strings of length >= 8 (= >= 2 glyph IDs of 4 hex chars each)
        for hex_str in re.findall(r"<([0-9A-Fa-f]{8,})>\s*Tj", text):
            word = "".join(
                glyph_map.get(int(hex_str[i : i + 4], 16), "")
                for i in range(0, len(hex_str), 4)
            )
            if re.match(r"^[a-z][a-z\-]*$", word) and len(word) >= 2:
                words.append(word)

    return sorted(set(words))


def main():
    os.makedirs(LEXICONS_DIR, exist_ok=True)

    for label, pdf_path, out_path in [
        ("positive", POSITIVE_PDF, POSITIVE_OUT),
        ("negative", NEGATIVE_PDF, NEGATIVE_OUT),
    ]:
        if not os.path.exists(pdf_path):
            print(f"ERROR: PDF not found: {pdf_path}")
            continue

        print(f"Extracting {label} words from: {os.path.basename(pdf_path)}")
        words = extract_words_from_pdf(pdf_path)

        with open(out_path, "w", encoding="utf-8") as f:
            f.write("\n".join(words) + "\n")

        print(f"  → {len(words)} unique words written to: {os.path.basename(out_path)}")

    print("\nDone. Lexicon files are ready in: lexicons/")


if __name__ == "__main__":
    main()
