#!/usr/bin/env python3
"""
parse_gemini_raw.py

Takes a raw Gemini batchexecute response file and outputs the inner
conversation payload as clean JSON.

Usage:
    python parse_gemini_raw.py raw.txt
    -> writes raw_parsed.json
"""

import re, json, sys, os


def parse_raw(raw: str) -> list:
    # 1. Strip XSSI prefix )]}' if present (Google anti-scraping prefix)
    raw = re.sub(r"^\s*\)\s*\]\s*\}\s*'[\s\n]*", "", raw)

    # 2. Strip the leading chunk-length number (e.g. "44435\n")
    raw = re.sub(r"^\s*\d+\s*\n", "", raw)

    # 3. Split on inline chunk boundaries: ]<digits>[
    #    The main payload and control frames (di/af.httprm/e) are
    #    concatenated as: [main_payload]59[control1]27[control2]
    parts = re.split(r'(?<=\])\s*\d+\s*(?=\[)', raw)

    # 4. Parse each chunk — first one is the main payload
    chunks = []
    for part in parts:
        part = part.strip()
        if not part:
            continue
        try:
            chunks.append(json.loads(part))
        except json.JSONDecodeError:
            pass

    if not chunks:
        raise ValueError("No valid JSON chunks found in input")

    # 5. Main chunk structure: [["wrb.fr", "hNvQHb", "<json_string>", ...]]
    #    The inner conversation is double-encoded as a JSON string at index [0][2]
    main = chunks[0]
    try:
        payload_str = main[0][2]
    except (IndexError, TypeError):
        raise ValueError(f"Unexpected main chunk structure: {str(main)[:200]}")

    if not isinstance(payload_str, str):
        raise ValueError(f"Expected string at [0][2], got {type(payload_str)}")

    return json.loads(payload_str)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(f"Usage: {sys.argv[0]} <raw_response_file>")
        sys.exit(1)

    in_path = sys.argv[1]
    base, ext = os.path.splitext(in_path)
    out_path = base + "_parsed.json"

    with open(in_path, encoding="utf-8") as f:
        raw = f.read()

    inner = parse_raw(raw)

    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(inner, f, indent=2, ensure_ascii=False)

    print(f"OK -> {out_path}")