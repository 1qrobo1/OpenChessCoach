#!/usr/bin/env python3
"""
Polite, resumable stratified Chess.com Published-Data API collector for games
containing official `"accuracies"` (`white` and `black`).

Stratifies games across 6 Elo brackets:
  - 400-800   : [400, 800)
  - 800-1200  : [800, 1200)
  - 1200-1600 : [1200, 1600)
  - 1600-2000 : [1600, 2000)
  - 2000-2400 : [2000, 2400)
  - 2400+     : [2400, 4000]

Enforces:
  - Serial GET requests with descriptive User-Agent header
  - 250ms minimum spacing between requests
  - Exponential backoff on HTTP 429
  - Zero-leakage exclusion of all 19 official reference games by URL/ID and SAN hash
  - Resumable JSONL output + state checkpointing
"""

import argparse
import collections
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

USER_AGENT = "OpenChessCoach-AccuracyCalibration/1.0 (+https://github.com/openchesscoach)"
PUBAPI_BASE = "https://api.chess.com/pub"
MIN_DELAY_SEC = 0.25

BRACKETS = [
    ("400-800", 400, 800),
    ("800-1200", 800, 1200),
    ("1200-1600", 1200, 1600),
    ("1600-2000", 1600, 2000),
    ("2000-2400", 2000, 2400),
    ("2400+", 2400, 5000),
]

SEED_CLUBS = [
    "chess-beginners",
    "chess-com-developer-community",
    "team-usa",
    "the-chess-club",
    "chess-for-beginners",
    "india",
    "chess-club",
    "beginner-chess-club",
    "team-uk",
]


def rating_to_bracket(rating: float):
    for name, lo, hi in BRACKETS:
        if lo <= rating < hi:
            return name
    return None


def extract_game_id(url: str) -> str:
    if not url:
        return ""
    m = re.search(r"/(?:live|daily|game)/(\d+)", str(url))
    return m.group(1) if m else str(url).strip().rstrip("/")


def normalize_pgn_san_sequence(pgn: str) -> str:
    """Extract normalized SAN move tokens from PGN text (stripping headers, comments, move numbers, NAGs, results)."""
    if not pgn:
        return ""
    lines = [ln for ln in pgn.splitlines() if not ln.strip().startswith("[")]
    body = " ".join(lines)
    # Remove brace comments and parentheses variations
    body = re.sub(r"\{[^}]*\}", " ", body)
    while "(" in body:
        next_body = re.sub(r"\([^()]*\)", " ", body)
        if next_body == body:
            break
        body = next_body
    # Remove move numbers (e.g. 1. or 12...), NAGs ($1), and results
    body = re.sub(r"\b\d+\.(\.\.)?", " ", body)
    body = re.sub(r"\$\d+", " ", body)
    body = re.sub(r"\b(1-0|0-1|1/2-1/2|\*)\b", " ", body)
    tokens = [tok.rstrip("!?") for tok in body.split() if tok.strip()]
    return " ".join(tokens)


def san_hash(pgn: str) -> str:
    seq = normalize_pgn_san_sequence(pgn)
    return hashlib.sha256(seq.encode("utf-8")).hexdigest()


def parse_pgn_result(pgn: str, white_res: str, black_res: str) -> str:
    m = re.search(r'\[Result\s+"([^"]+)"\]', pgn or "")
    if m and m.group(1) in ("1-0", "0-1", "1/2-1/2"):
        return m.group(1)
    if white_res == "win":
        return "1-0"
    if black_res == "win":
        return "0-1"
    return "1/2-1/2"


def load_official_exclusions(md_path: Path):
    """Extract all 19 official reference game IDs, URLs, and SAN hashes."""
    excluded_ids = set()
    excluded_hashes = set()
    excluded_users = {"1qschool1"}
    if not md_path.exists():
        return excluded_ids, excluded_hashes, excluded_users

    text = md_path.read_text(encoding="utf-8")
    for m in re.finditer(r'\[Link\s+"([^"]+)"\]', text):
        gid = extract_game_id(m.group(1))
        if gid:
            excluded_ids.add(gid)

    # Extract fenced PGN blocks or [Event ...] blocks
    blocks = re.split(r"(?=\[Event\s+\")", text)
    for blk in blocks[1:]:
        # Trim at next markdown heading or fence
        blk = re.split(r"\n```|\n### ", blk, maxsplit=1)[0]
        seq = normalize_pgn_san_sequence(blk)
        if len(seq.split()) >= 6:
            excluded_hashes.add(hashlib.sha256(seq.encode("utf-8")).hexdigest())

    return excluded_ids, excluded_hashes, excluded_users


class PoliteClient:
    def __init__(self, delay_sec: float = MIN_DELAY_SEC, max_retries: int = 5):
        self.delay_sec = delay_sec
        self.max_retries = max_retries
        self.last_req_ts = 0.0
        self.req_count = 0

    def get_json(self, url: str):
        backoff = 1.0
        for attempt in range(self.max_retries):
            elapsed = time.monotonic() - self.last_req_ts
            if elapsed < self.delay_sec:
                time.sleep(self.delay_sec - elapsed)
            self.last_req_ts = time.monotonic()
            self.req_count += 1
            req = urllib.request.Request(
                url,
                headers={
                    "User-Agent": USER_AGENT,
                    "Accept": "application/json",
                },
            )
            try:
                with urllib.request.urlopen(req, timeout=20) as resp:
                    return json.loads(resp.read().decode("utf-8"))
            except urllib.error.HTTPError as err:
                if err.code == 429:
                    retry_after = err.headers.get("Retry-After")
                    sleep_s = float(retry_after) if retry_after and retry_after.isdigit() else backoff
                    sleep_s = min(30.0, max(sleep_s, backoff))
                    print(f"[429] Rate limited on {url}; backing off {sleep_s:.1f}s", file=sys.stderr, flush=True)
                    time.sleep(sleep_s)
                    backoff = min(30.0, backoff * 2.0)
                    continue
                if err.code in (404, 410):
                    return None
                if 500 <= err.code < 600:
                    time.sleep(backoff)
                    backoff = min(16.0, backoff * 2.0)
                    continue
                return None
            except Exception:
                time.sleep(backoff)
                backoff = min(16.0, backoff * 2.0)
        return None


def seed_queues(client: PoliteClient, queues: dict, visited_users: set, excluded_users: set):
    """Populate initial candidate players across Elo bands from titled lists, leaderboards, and public clubs."""
    def enqueue(bracket: str, username: str):
        u = str(username or "").strip().lower()
        if not u or u in visited_users or u in excluded_users:
            return
        if u not in queues[bracket]:
            queues[bracket].append(u)

    # 1. Leaderboards (high rated 2400+)
    lb = client.get_json(f"{PUBAPI_BASE}/leaderboards")
    if isinstance(lb, dict):
        for key in ("live_rapid", "live_blitz", "live_bullet"):
            for entry in (lb.get(key) or [])[:35]:
                enqueue("2400+", entry.get("username"))

    # 2. Titled lists for 2400+, 2000-2400, 1600-2000
    for title, bracket, limit in [
        ("GM", "2400+", 50),
        ("IM", "2000-2400", 60),
        ("FM", "2000-2400", 60),
        ("CM", "1600-2000", 80),
        ("WCM", "1600-2000", 80),
        ("WNM", "1600-2000", 60),
    ]:
        data = client.get_json(f"{PUBAPI_BASE}/titled/{title}")
        if isinstance(data, dict):
            players = data.get("players") or []
            # Stride through list so we don't just get 'a...' handles
            step = max(1, len(players) // limit)
            for u in players[::step][:limit]:
                enqueue(bracket, u)

    # 3. Public clubs for 400-800, 800-1200, 1200-1600, 1600-2000
    low_brackets = ["400-800", "800-1200", "1200-1600", "1600-2000"]
    club_users = []
    for club in SEED_CLUBS:
        data = client.get_json(f"{PUBAPI_BASE}/club/{club}/members")
        if not isinstance(data, dict):
            continue
        # Weekly active members are most likely to have recent reviewed games with accuracies
        weekly = data.get("weekly") or []
        monthly = data.get("monthly") or []
        for entry in (weekly[:60] + monthly[:40]):
            u = entry.get("username") if isinstance(entry, dict) else entry
            if u:
                club_users.append(str(u).lower())
        if len(club_users) >= 240:
            break

    # Distribute club members across the lower/mid brackets so snowballing discovers exact Elo neighbors quickly
    for i, u in enumerate(club_users):
        enqueue(low_brackets[i % len(low_brackets)], u)


def main():
    parser = argparse.ArgumentParser(description="Collect stratified Chess.com PubAPI games with official accuracies.")
    parser.add_argument("--out", default="/tmp/ml_eval/pubapi_accuracies.jsonl", help="Output JSONL path")
    parser.add_argument("--state", default="/tmp/ml_eval/pubapi_collector_state.json", help="Checkpoint state path")
    parser.add_argument(
        "--official-md",
        default="public/assets/aistudio/1qschool1_Game_Review_Transcriptions_67893c04.md",
        help="Official 19-game reference markdown for zero-leakage exclusion",
    )
    parser.add_argument("--target-per-bracket", type=int, default=650, help="Target games per Elo bracket (default: 650)")
    parser.add_argument("--max-archives-per-user", type=int, default=3, help="Recent monthly archives to scan per user")
    parser.add_argument("--max-games-per-user", type=int, default=45, help="Cap games contributed by a single user for diversity")
    parser.add_argument("--max-requests", type=int, default=1200, help="Hard cap on HTTP requests per run")
    parser.add_argument("--delay", type=float, default=MIN_DELAY_SEC, help="Delay between serial GET requests (seconds)")
    args = parser.parse_args()

    out_path = Path(args.out)
    state_path = Path(args.state)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    excluded_ids, excluded_hashes, excluded_users = load_official_exclusions(Path(args.official_md))
    print(
        f"[init] Loaded {len(excluded_ids)} official game IDs and {len(excluded_hashes)} SAN hashes for zero-leakage exclusion.",
        flush=True,
    )

    bracket_counts = {name: 0 for name, _, _ in BRACKETS}
    seen_game_ids = set()
    seen_san_hashes = set()
    visited_users = set()
    queues = {name: collections.deque() for name, _, _ in BRACKETS}

    # Resume from existing JSONL if present
    if out_path.exists():
        with out_path.open("r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    rec = json.loads(line)
                except json.JSONDecodeError:
                    continue
                gid = rec.get("game_id")
                sh = rec.get("san_hash")
                b = rec.get("bracket")
                if gid:
                    seen_game_ids.add(gid)
                if sh:
                    seen_san_hashes.add(sh)
                if b in bracket_counts:
                    bracket_counts[b] += 1

    if state_path.exists():
        try:
            st = json.loads(state_path.read_text(encoding="utf-8"))
            visited_users.update(st.get("visited_users") or [])
            for b, lst in (st.get("queues") or {}).items():
                if b in queues:
                    queues[b].extend(u for u in lst if u not in visited_users and u not in excluded_users)
        except Exception:
            pass

    client = PoliteClient(delay_sec=args.delay)

    if sum(len(q) for q in queues.values()) < 30:
        print("[seed] Seeding initial queues from Chess.com PubAPI...", flush=True)
        seed_queues(client, queues, visited_users, excluded_users)
        print(
            "[seed] Queue sizes: " + ", ".join(f"{b}:{len(q)}" for b, q in queues.items()),
            flush=True,
        )

    def save_state():
        payload = {
            "visited_users": sorted(visited_users),
            "bracket_counts": bracket_counts,
            "queues": {b: list(q)[:400] for b, q in queues.items()},
        }
        state_path.write_text(json.dumps(payload), encoding="utf-8")

    def all_targets_met():
        return all(c >= args.target_per_bracket for c in bracket_counts.values())

    def pick_next_user():
        # Pick from the most under-filled bracket that has queued candidates
        underfilled = [
            (bracket_counts[b], b)
            for b, _, _ in BRACKETS
            if bracket_counts[b] < args.target_per_bracket and len(queues[b]) > 0
        ]
        if not underfilled:
            # Fall back to any non-empty queue so opponent snowballing refills empty brackets
            fallback = [(len(queues[b]), b) for b, _, _ in BRACKETS if len(queues[b]) > 0]
            if not fallback:
                return None, None
            fallback.sort(reverse=True)
            b = fallback[0][1]
        else:
            underfilled.sort()
            b = underfilled[0][1]

        while queues[b]:
            u = queues[b].popleft()
            if u not in visited_users and u not in excluded_users:
                return b, u
        return None, None

    t0 = time.monotonic()
    last_report = t0

    with out_path.open("a", encoding="utf-8") as out_f:
        while not all_targets_met() and client.req_count < args.max_requests:
            src_bracket, username = pick_next_user()
            if not username:
                print("[warn] All queues exhausted before reaching targets.", flush=True)
                break
            visited_users.add(username)

            arch_data = client.get_json(f"{PUBAPI_BASE}/player/{username}/games/archives")
            if not isinstance(arch_data, dict):
                continue
            archives = arch_data.get("archives") or []
            if not archives:
                continue

            # Scan most recent monthly archives first
            recent_archives = list(reversed(archives[-args.max_archives_per_user :]))
            added_for_user = 0

            for arch_url in recent_archives:
                if client.req_count >= args.max_requests or added_for_user >= args.max_games_per_user:
                    break
                games_data = client.get_json(arch_url)
                if not isinstance(games_data, dict):
                    continue
                games = games_data.get("games") or []
                for g in games:
                    if g.get("rules") != "chess":
                        continue
                    time_class = g.get("time_class")
                    if time_class not in ("bullet", "blitz", "rapid", "daily"):
                        continue
                    white = g.get("white") or {}
                    black = g.get("black") or {}
                    w_elo = white.get("rating")
                    b_elo = black.get("rating")
                    w_user = str(white.get("username") or "").strip().lower()
                    b_user = str(black.get("username") or "").strip().lower()
                    if not isinstance(w_elo, int) or not isinstance(b_elo, int):
                        continue
                    if w_elo < 100 or b_elo < 100:
                        continue

                    # Snowball opponents into their respective rating brackets if under-filled
                    opp_user, opp_elo = (b_user, b_elo) if w_user == username else (w_user, w_elo)
                    opp_bracket = rating_to_bracket(opp_elo)
                    if (
                        opp_bracket
                        and opp_user
                        and opp_user not in visited_users
                        and opp_user not in excluded_users
                        and len(queues[opp_bracket]) < 350
                    ):
                        queues[opp_bracket].append(opp_user)

                    # Strict filter: must contain official accuracies for both sides
                    acc = g.get("accuracies")
                    if not isinstance(acc, dict):
                        continue
                    w_acc = acc.get("white")
                    b_acc = acc.get("black")
                    if not isinstance(w_acc, (int, float)) or not isinstance(b_acc, (int, float)):
                        continue
                    if not (0.0 <= w_acc <= 100.0 and 0.0 <= b_acc <= 100.0):
                        continue

                    pgn = g.get("pgn")
                    if not pgn or not isinstance(pgn, str):
                        continue

                    # Exclude official 19 games & 1qschool1
                    if w_user in excluded_users or b_user in excluded_users:
                        continue
                    gid = extract_game_id(g.get("url") or "")
                    if not gid or gid in excluded_ids or gid in seen_game_ids:
                        continue

                    san_seq = normalize_pgn_san_sequence(pgn)
                    ply_count = len(san_seq.split())
                    if ply_count < 10:
                        continue
                    sh = hashlib.sha256(san_seq.encode("utf-8")).hexdigest()
                    if sh in excluded_hashes or sh in seen_san_hashes:
                        continue

                    avg_elo = 0.5 * (w_elo + b_elo)
                    bracket = rating_to_bracket(avg_elo)
                    if not bracket or bracket_counts[bracket] >= args.target_per_bracket:
                        continue

                    rec = {
                        "game_id": gid,
                        "url": g.get("url") or "",
                        "san_hash": sh,
                        "bracket": bracket,
                        "ply_count": ply_count,
                        "time_class": time_class,
                        "time_control": str(g.get("time_control") or ""),
                        "rated": bool(g.get("rated", True)),
                        "result": parse_pgn_result(pgn, white.get("result", ""), black.get("result", "")),
                        "end_time": g.get("end_time"),
                        "white": {
                            "username": white.get("username") or "",
                            "rating": w_elo,
                            "accuracy": round(float(w_acc), 2),
                            "result": white.get("result") or "",
                        },
                        "black": {
                            "username": black.get("username") or "",
                            "rating": b_elo,
                            "accuracy": round(float(b_acc), 2),
                            "result": black.get("result") or "",
                        },
                        "pgn": pgn,
                    }
                    out_f.write(json.dumps(rec) + "\n")
                    seen_game_ids.add(gid)
                    seen_san_hashes.add(sh)
                    bracket_counts[bracket] += 1
                    added_for_user += 1
                    if added_for_user >= args.max_games_per_user:
                        break

            out_f.flush()
            now = time.monotonic()
            if now - last_report >= 10.0:
                save_state()
                total = sum(bracket_counts.values())
                counts_str = " ".join(f"{b}={bracket_counts[b]}" for b, _, _ in BRACKETS)
                print(
                    f"[progress] {now - t0:5.1f}s reqs={client.req_count} users={len(visited_users)} total={total} | {counts_str}",
                    flush=True,
                )
                last_report = now

    save_state()
    total = sum(bracket_counts.values())
    counts_str = " ".join(f"{b}={bracket_counts[b]}" for b, _, _ in BRACKETS)
    print(
        f"[done] {time.monotonic() - t0:.1f}s reqs={client.req_count} users={len(visited_users)} total={total} | {counts_str}",
        flush=True,
    )


if __name__ == "__main__":
    main()
