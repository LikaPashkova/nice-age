#!/usr/bin/env python3
import os
import re
import sys

MIN_LEN, MAX_LEN = 3, 8
ALPHA = set("абвгґдеєжзиіїйклмнопрстуфхцчшщьюя")
SOURCES = ["base.lst", "pronouns.lst", "exceptions.lst", "arch.lst"]
BLOCK_FILES = ["vulgar.lst", "vulgar_obsc.lst"]
BAD = re.compile(r":(bad|vulg|obsc|slang|alt|subst|abbr|prop|fname|lname|pname|geo)\b")

def first_token(line):
    return line.split()[0].lower() if line.split() else ""

def read_lines(path):
    with open(path, encoding="utf-8") as f:
        for raw in f:
            line = raw.rstrip("\n")
            if not line.strip() or line.lstrip().startswith("#"):
                continue
            if line[0] in " \t+":
                continue
            yield line.split("#", 1)[0].rstrip().rstrip("\\").rstrip()

def words_from(path):
    for line in read_lines(path):
        if BAD.search(line):
            continue
        parts = line.split()
        if len(parts) < 2:
            continue
        word = parts[0]
        if parts[1].startswith("/"):
            yield word
        elif len(parts) == 2 or parts[1][0] in ":^":
            yield word
        else:
            lemma, tag = parts[1], parts[2]
            if word == lemma or "v_naz" in tag:
                yield word

def ok(word):
    return MIN_LEN <= len(word) <= MAX_LEN and all(c in ALPHA for c in word)

def main():
    if len(sys.argv) != 3:
        sys.exit("usage: python3 tools/build-dict.py <path/to/dict_uk> <out.txt>")
    root = os.path.join(sys.argv[1], "data", "dict")
    blocked = set()
    for name in BLOCK_FILES:
        path = os.path.join(root, name)
        if os.path.exists(path):
            blocked.update(first_token(line) for line in read_lines(path))
    own = os.path.join(os.path.dirname(os.path.abspath(__file__)), "dict-block.txt")
    if os.path.exists(own):
        blocked.update(first_token(line) for line in read_lines(own))
    words = set()
    stats = {}
    for name in SOURCES:
        path = os.path.join(root, name)
        if not os.path.exists(path):
            continue
        before = len(words)
        words.update(w for w in words_from(path) if ok(w) and w not in blocked)
        stats[name] = len(words) - before
    out = sorted(w.upper() for w in words)
    os.makedirs(os.path.dirname(os.path.abspath(sys.argv[2])), exist_ok=True)
    with open(sys.argv[2], "w", encoding="utf-8") as f:
        f.write("\n".join(out) + "\n")
    by_len = {}
    for w in out:
        by_len[len(w)] = by_len.get(len(w), 0) + 1
    print(f"{len(out)} words -> {sys.argv[2]} ({os.path.getsize(sys.argv[2]) // 1024} KB)")
    print("added per source:", stats)
    print("by length:", dict(sorted(by_len.items())))

if __name__ == "__main__":
    main()
