# Phase 6 — adversarial evidence audit

Every non-benchmark `A2` and `B` record was re-read from its original source and interrogated against a fixed
checklist. Nothing was upgraded on chess grounds, no engine was consulted, and no record was deleted.

| | Before | After |
| --- | --- | --- |
| audited records | — | **28** (9 `A2`, 19 `B`) |
| `A2` | 9 | **12** |
| `B` | 19 | **16** |
| downgraded | — | **0** |
| removed | — | **0** |

Dataset totals after applying the audit: **A1 0 / A2 112 / B 16 / C 332 = 460 records** (the 100 Chessigma
benchmark examples are inside the `A2` figure and remain byte-identical, `evaluation_set_member: true`).

* machine output: `phase6_evidence_audit.jsonl` (one row per record, all checks + the decision)
* change ledger: `raw/phase6_change_ledger.json`
* applier: `scripts/apply_phase6_audit.mjs` → `npm run phase6:apply`
* auditor: `scripts/phase6_audit.mjs` → `npm run phase6:audit`

## Method

Each row records seven checks and the reasoning that follows from them:

| Check | Question |
| --- | --- |
| `ply_equals_move_plus_one` | does `move=` in the share URL resolve to the claimed half-move? (`move` is 0-based) |
| `san_at_ply_matches_replay` | does the PGN, replayed from move 1, actually play that SAN at that ply? |
| `pgn_replays` | is the PGN legal chess at all? |
| `has_classification_param` | does the link itself carry `classification=brilliant`, or a conflicting label? |
| `claim_in_post_text` | does *the poster* state Brilliant next to the link, rather than the thread implying it? |
| `thread_negates_brilliant` | does a reply deny the badge **for this game**? |
| `conflicting_share_links_for_game` | does the same game appear with different pinned moves elsewhere? |

The verdict then follows one rule set, and only that rule set:

* **A2** — the link pins the ply *and* either carries `classification=brilliant` or sits beside a post-level
  claim from the poster, *and* no contradiction names this game.
* **B** — the ply is pinned and the claim exists, but the classification is only implied by the thread.
* **contradicted / rejected** — the artifact itself disagrees (for example the link carries
  `classification=GreatFind`), or the PGN cannot be replayed.

A URL parameter is never treated as first-party proof: `move=` only locates a ply. A1 remains impossible
anonymously, so nothing in this audit can create one.

## What the audit changed

Three records moved `B → A2`. All three failed the earlier pipeline for the same reason: a *thread-level*
remark was allowed to cap a *post-level* claim. The contradiction rule was too broad — a reply about a
different game, or a general remark about the thread's topic, was being applied to a specific, pinned claim.

### 1. `164878787853` — Bxe4, ply 16 (trosh2569 v Marvelbarath) — the Phase-5 case

This is the record the phase asked about specifically, because its **thread title** appears to contradict it:
*"why does it say that i got a brilliant in the move reaval at the end of the game but there was no br…"*.

Read in full, the title is the original poster complaining that a **different** game showed no Brilliant on
re-analysis. The post under audit is a separate claim in the same thread: *"Check out this brilliant move"*
beside `…?tab=review&move=15`, which resolves to ply 16 = `f5e4` = **Bxe4**, and the PGN replays to that exact
move. Nothing in the thread disputes this game.

**Verdict: A2.** Not contradicted (the contradiction belongs to another game), not rejected (the claim, the
ply and the replay all agree). Kept at B would have been defensible only if the title were evidence about
*this* game, which it is not.

### 2. `144133915738` — f4, ply 63 (chessslayer_o0 v NOMARLL)

Post-level claim *"brilliant move at elo btw"* beside `move=62` → ply 63. The remark that had capped it —
*"these are blunders, not brilliants"* — refers to a position other posters were discussing and names
neither player. **Verdict: A2.**

### 3. `146400603212` — Nxe4, ply 10 (drstone6969 v aslaop)

Post-level claim *"have ELO and still got this brilliant move"* beside `move=9` → ply 10. Same over-broad
thread cap. **Verdict: A2.**

## What the audit deliberately did *not* change

* **`75923013869` — h6, ply 71 — kept at `B`.** Here the dispute *does* concern this game: a reply states the
  game had "zero brilliant moves" on re-analysis. That is an engine-based objection, not a Chess.com label,
  so it cannot demote the record outright — but it does mean the claim is contested, and `B` is the honest
  grade. The automated name matcher scored `dispute_mentions_this_game: false` (it looks for player names and
  finds none); a human read of the reply was required to see that it is about this game. This is the one place
  where the human decision overrides a machine check, and it overrides it *downwards*.
* **`167150217446` — Rxd5+, ply 50 — stays `B`.** Two different pinned moves for the same game were seen, so
  the evidence does not single out one ply; `conflicting_share_links_for_game` is recorded as true.
* **All 9 existing `A2`s were confirmed, not re-graded.** Four of them rest on `classification=brilliant`
  directly, five on a post-level claim beside a pinned link. Re-reading them produced no new doubts and no
  new certainty, so their grade stands unchanged.

## Full record-by-record result

`A→B` means the grade before and after this audit. `flags` are the checks that fired.

| game id | ply | move | grade | verdict | players | flags |
| --- | --- | --- | --- | --- | --- | --- |
| 73679360485 | 30 | Nd4 | A2→A2 | confirm | ishowspeedbro v Astra_44 | class=brilliant |
| 120872911292 | 30 | Nxg3 | A2→A2 | confirm | profe_pano_oaxaca v TwistedGalaxyy | class=brilliant |
| 137145655287 | 79 | Kb3 | B→B | confirm | yyyijij v alice5555512 | post-claim |
| 55922072481 | 71 | Rg3 | A2→A2 | confirm | frSungJinwoo v Isak57 | class=brilliant, post-claim |
| 110191233459 | 47 | Bxc5 | B→B | confirm | GratefulChessAddict v sirkay1985 | post-claim |
| 81746086098 | 48 | bxa3 | A2→A2 | confirm | Dooksiepoo v Illbtw | class=brilliant, post-claim |
| 63758439325 | 9 | O-O | A2→A2 | confirm | juicygg v KnowingPerson | post-claim (documented prose-SAN exception) |
| 141384951736 | 23 | Nd5 | A2→A2 | confirm | hopeuwinbro v kgeiitsitsi | class=brilliant, post-claim |
| 167150217446 | 50 | Rxd5+ | B→B | confirm | Lennard143 v Yogeshonale | conflicting links |
| 167199868572 | 7 | Qxf7# | B→B | confirm | Yogeshonale v Moragao | — |
| 169545065020 | 16 | Qh4# | B→B | confirm | aginkya v Yogeshonale | — |
| 169780506354 | 25 | Bxh6 | B→B | confirm | PRANAV_YUVARAJ v MrJellyJelly1 | — |
| 95979208956 | 24 | Ng4 | B→B | confirm | kikass2 v Tsvzr | — |
| 121382349088 | 110 | Qee5# | B→B | confirm | create626 v johnthew | — |
| 137453196222 | 37 | Qxe1+ | B→B | confirm | I_really_want_to_be_a_GM v Martitouch | — |
| 137559774812 | 16 | Nxg3 | B→B | confirm | Pitounet1 v I_really_want_to_be_a_GM | — |
| 144133915738 | 63 | f4 | **B→A2** | upgrade | chessslayer_o0 v NOMARLL | post-claim |
| 146400603212 | 10 | Nxe4 | **B→A2** | upgrade | drstone6969 v aslaop | post-claim |
| 92346706877 | 11 | Bxf7+ | B→B | confirm | PATRlCKSTAR2 v mamoldinho10 | — |
| 170000638898 | 33 | Nf4 | A2→A2 | confirm | beeniest1 v ARJUSUIIII | post-claim |
| 75923013869 | 71 | h6 | B→B | confirm (disputed) | jonathanzacharia1 v sorecalves | post-claim, dispute names this game |
| 620826257 | 5 | Nxe5 | B→B | confirm | Rookierockrobthebank v LiverpoolWolvesInter | — |
| 174062826552 | 25 | O-O-O | B→B | confirm | GrayLoveJToH v Hesh12345 | — |
| 108181198734 | 19 | Nxe6 | B→B | confirm | NotPanthion v sasuketae | — |
| 108719044582 | 39 | Nd5 | B→B | confirm | NotPanthion v PsychoMicah | — |
| 140217215288 | 7 | Nxe5 | A2→A2 | confirm | Eritheguy v chrislear13 | post-claim |
| 171309905458 | 38 | Bb4 | A2→A2 | confirm | Yanh_chess v only-100 | class=brilliant, post-claim |
| 164878787853 | 16 | Bxe4 | **B→A2** | upgrade | trosh2569 v Marvelbarath | post-claim |

Sixteen `B` records stay `B` for one structural reason: the ply is pinned but nothing in the artifact says
*Brilliant*. They are not weak evidence of a different claim — they are exactly what `B` is for, and no audit
can promote them without a label that does not exist in the source.

## Unusual classifications

The audit does not reject a classification because it looks strange to a human or an engine. `bxa3` (ply 48),
`O-O` (ply 9), `O-O-O` (ply 25), `Kb3` (ply 79) and `Qee5#` (ply 110) are all retained. Castling and king
moves can be labelled Brilliant by Chess.com; whether that is *plausible* is not a question this dataset
answers. The only thing that would remove such a record is evidence that the label is not there.

## Duplicated or quoted evidence

Several phase-3 records were captured from forum quoting, where the surrounding text is a quote block. Those
are flagged `quote_degraded` in `phase3` context: the quote formatting is lossy, but the pinned link and the
replayed PGN are what the grade rests on, not the prose. No record was upgraded *because* of a quote.

## Reproducing and applying

```bash
npm run phase6:audit    # regenerate phase6_evidence_audit.jsonl + raw/phase6_change_ledger.json
npm run phase6:apply    # write the verdicts onto the records (idempotent)
npm run build && npm run validate
```

`apply_phase6_audit.mjs` never deletes a record and never rewrites evidence. It sets
`classification.evidence_grade`, the matching `verification_status`, and a `phase6_audit` block that keeps the
previous grade, the verdict, the reason and the timestamp. The original text of each record is untouched. If
the resolver is re-run, apply the audit again — the audit file is the source of truth for these three grades.

## Limitations

* The audit is a human reading of archived HTML. Where a forum renders post text through JavaScript, the quote
  may be degraded; that is recorded rather than papered over.
* `A2` still means *second-party documented*, not first-party. No record in this phase, and none in the
  dataset, is `A1`.
* The two contested calls (Bxe4 upgraded, h6 kept at B) are documented judgments. Another reviewer could read
  h6 the other way; the reasoning is in the JSONL so it can be challenged without re-crawling anything.
