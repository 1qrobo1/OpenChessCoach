"""Tactical Threat Translator for OpenChessCoach.

Intercepts a Stockfish Principal Variation (PV) after a Mistake, Miss, or Blunder,
analyzes the resulting python-chess board state and move tree, and translates raw
engine lines into concise, human-readable coaching prose without spoiling the
engine's best move.
"""

from __future__ import annotations

import json
import re
import sys
from typing import Any, Iterable, Optional

import chess

MATE_THREAT_MESSAGE = "This walks into a forced checkmate."
FORK_MESSAGE = "This move allows a fork."
MATERIAL_LOSS_MESSAGE = "This blunders material. Look at what your opponent can play."
MISS_THREAT_MESSAGE = "This misses a tactical chance and lets your opponent take over."
GENERIC_THREAT_MESSAGE = "This hands your opponent a strong reply. Look at what your opponent can play."

PIECE_VALUES: dict[int, int] = {
    chess.PAWN: 1,
    chess.KNIGHT: 3,
    chess.BISHOP: 3,
    chess.ROOK: 5,
    chess.QUEEN: 9,
    chess.KING: 100,
}

_MATE_SCORE_RE = re.compile(r"#\s*M?\s*([+-]?\d+)", re.IGNORECASE)
_MATE_SIGN_ONLY_RE = re.compile(r"#\s*-\s*$")


def _normalize_pv(pv_uci: Iterable[str] | str | None) -> list[str]:
    if not pv_uci:
        return []
    if isinstance(pv_uci, str):
        return [tok.strip() for tok in pv_uci.split() if tok.strip()]
    return [str(tok).strip() for tok in pv_uci if str(tok).strip()]


def _parse_mate_from_score(score: Optional[str]) -> Optional[int]:
    if not score:
        return None
    text = str(score).strip()
    match = _MATE_SCORE_RE.search(text)
    if match:
        try:
            return int(match.group(1))
        except ValueError:
            return None
    if _MATE_SIGN_ONLY_RE.search(text):
        return -1
    return None


class TacticalAnalyzer:
    """Translates Stockfish PV replies after a blunder into coaching prose."""

    def material_balance(self, board: chess.Board, perspective: chess.Color) -> int:
        """Return material balance (in pawn units) from `perspective`'s point of view."""
        total = 0
        for piece_type in (chess.PAWN, chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN):
            value = PIECE_VALUES[piece_type]
            total += len(board.pieces(piece_type, perspective)) * value
            total -= len(board.pieces(piece_type, not perspective)) * value
        return total

    def is_opponent_forced_mate(
        self,
        blunderer_color: chess.Color,
        eval_cp: Optional[float] = None,
        eval_mate: Optional[int] = None,
        eval_score: Optional[str] = None,
    ) -> bool:
        """Return True when the evaluation represents a forced checkmate against `blunderer_color`.

        Supports both White-oriented scores (`#M-3` / `rawCp <= -9900` for Black mating White,
        `#M3` / `rawCp >= 9900` for White mating Black) and side-to-move `# -` notation.
        """
        score_text = str(eval_score or "").strip()
        if score_text and re.search(r"#\s*-", score_text):
            # `# -` or `#-3` indicates forced mate against White (or side to move).
            if blunderer_color == chess.WHITE:
                return True
            # If the caller supplied a relative `# -` score for Black with no conflicting White cp:
            if eval_cp is None and eval_mate is None and not re.search(r"#M", score_text, re.IGNORECASE):
                return True

        parsed_mate = eval_mate if eval_mate is not None else _parse_mate_from_score(score_text)
        if parsed_mate is not None:
            if blunderer_color == chess.WHITE and parsed_mate < 0:
                return True
            if blunderer_color == chess.BLACK and parsed_mate > 0:
                return True

        if eval_cp is not None:
            if blunderer_color == chess.WHITE and eval_cp <= -9900:
                return True
            if blunderer_color == chess.BLACK and eval_cp >= 9900:
                return True

        return False

    def detect_mate_threat(
        self,
        blunderer_color: chess.Color,
        eval_before_cp: Optional[float] = None,
        eval_after_cp: Optional[float] = None,
        eval_before_mate: Optional[int] = None,
        eval_after_mate: Optional[int] = None,
        eval_before_score: Optional[str] = None,
        eval_after_score: Optional[str] = None,
        board_after_blunder: Optional[chess.Board] = None,
        reply_move: Optional[chess.Move] = None,
    ) -> bool:
        """Return True if the blunder walked from a non-mate evaluation into a forced checkmate."""
        if board_after_blunder is not None and reply_move is not None:
            probe = board_after_blunder.copy()
            if reply_move in probe.legal_moves:
                probe.push(reply_move)
                if probe.is_checkmate():
                    return True

        was_already_mated = self.is_opponent_forced_mate(
            blunderer_color,
            eval_cp=eval_before_cp,
            eval_mate=eval_before_mate,
            eval_score=eval_before_score,
        )
        now_mated = self.is_opponent_forced_mate(
            blunderer_color,
            eval_cp=eval_after_cp,
            eval_mate=eval_after_mate,
            eval_score=eval_after_score,
        )
        return now_mated and not was_already_mated

    def detect_fork(self, board_after_blunder: chess.Board, reply_move: chess.Move) -> bool:
        """Return True if the opponent's punishing move forks two higher-value pieces.

        Example: a Knight moving to c7 simultaneously attacking a King and a Rook
        in the python-chess move tree.
        """
        if reply_move not in board_after_blunder.legal_moves:
            return False

        board = board_after_blunder.copy()
        opponent_color = board.turn
        blunderer_color = not opponent_color
        board.push(reply_move)

        attacker = board.piece_at(reply_move.to_square)
        if attacker is None or attacker.color != opponent_color:
            return False

        attacker_value = PIECE_VALUES.get(attacker.piece_type, 0)
        attacked_squares = board.attacks(reply_move.to_square)

        higher_value_targets: list[tuple[int, int]] = []
        king_attacked = False
        undefended_valuable_targets = 0

        for sq in attacked_squares:
            target = board.piece_at(sq)
            if target is None or target.color != blunderer_color:
                continue
            target_value = PIECE_VALUES.get(target.piece_type, 0)
            if target.piece_type == chess.KING:
                king_attacked = True
            if target_value > attacker_value:
                higher_value_targets.append((sq, target_value))
            elif target_value >= PIECE_VALUES[chess.KNIGHT] and not board.is_attacked_by(blunderer_color, sq):
                undefended_valuable_targets += 1

        # Primary fork rule: attacking 2+ pieces strictly higher in value than the forker
        # (e.g., Knight attacking King + Rook, Knight attacking Queen + Rook, Pawn attacking two minors).
        if len(higher_value_targets) >= 2:
            return True

        # Royal fork with a major piece checking the King while hitting an undefended piece.
        if king_attacked and undefended_valuable_targets >= 1:
            return True

        return False

    def detect_material_loss(
        self,
        board_after_blunder: chess.Board,
        pv_moves: list[chess.Move],
    ) -> tuple[bool, int]:
        """Compare material balance before and after the opponent's punishing PV sequence.

        Returns `(wins_material, material_lost_by_blunderer)`.
        """
        if not pv_moves:
            return False, 0

        opponent_color = board_after_blunder.turn
        blunderer_color = not opponent_color
        balance_before = self.material_balance(board_after_blunder, blunderer_color)

        first_move = pv_moves[0]
        if first_move not in board_after_blunder.legal_moves:
            return False, 0

        first_is_capture = board_after_blunder.is_capture(first_move)
        captured_piece = board_after_blunder.piece_at(first_move.to_square)
        captured_val = (
            PIECE_VALUES.get(captured_piece.piece_type, 0)
            if captured_piece is not None
            else (PIECE_VALUES[chess.PAWN] if first_is_capture else 0)
        )
        attacker_piece = board_after_blunder.piece_at(first_move.from_square)
        attacker_val = PIECE_VALUES.get(attacker_piece.piece_type, 0) if attacker_piece else 0

        # Evaluate board immediately after opponent's punishing move.
        board_after_first = board_after_blunder.copy()
        board_after_first.push(first_move)
        immediate_loss = balance_before - self.material_balance(board_after_first, blunderer_color)

        # If a multi-ply PV is available, follow the tactical sequence (up to 4 plies)
        # so equal recaptures do not masquerade as material blunders while forks/captures do.
        if len(pv_moves) >= 2:
            probe = board_after_blunder.copy()
            plies_played = 0
            for move in pv_moves[:4]:
                if move not in probe.legal_moves:
                    break
                probe.push(move)
                plies_played += 1
            if plies_played >= 2:
                balance_after_pv = self.material_balance(probe, blunderer_color)
                pv_loss = balance_before - balance_after_pv
                if pv_loss >= 1:
                    return True, pv_loss
                # If the PV ends on an odd ply after a capture where blunderer hasn't recaptured yet,
                # pv_loss is already checked above; if equal after recapture, not a material loss.
                return False, max(0, pv_loss)

        # Single-move PV: check whether opponent wins material cleanly on the punishing move.
        if immediate_loss >= 1:
            destination_defended = board_after_first.is_attacked_by(blunderer_color, first_move.to_square)
            if not destination_defended or captured_val > attacker_val or immediate_loss >= PIECE_VALUES[chess.KNIGHT]:
                return True, immediate_loss

        return False, max(0, immediate_loss)

    def analyze_blunder(
        self,
        fen_after_blunder: str,
        pv_uci: Iterable[str] | str | None,
        *,
        eval_before_cp: Optional[float] = None,
        eval_after_cp: Optional[float] = None,
        eval_before_mate: Optional[int] = None,
        eval_after_mate: Optional[int] = None,
        eval_before_score: Optional[str] = None,
        eval_after_score: Optional[str] = None,
        classification_type: str = "blunder",
    ) -> dict[str, Any]:
        """Translate a Stockfish PV after a blunder into structured threat coaching prose."""
        board = chess.Board(fen_after_blunder)
        opponent_color = board.turn
        blunderer_color = not opponent_color

        pv_tokens = _normalize_pv(pv_uci)
        pv_moves: list[chess.Move] = []
        walk = board.copy()
        for token in pv_tokens:
            try:
                move = chess.Move.from_uci(token)
            except ValueError:
                break
            if move not in walk.legal_moves:
                break
            pv_moves.append(move)
            walk.push(move)

        first_move = pv_moves[0] if pv_moves else None
        threat_move_uci = first_move.uci() if first_move else None
        threat_move_san = board.san(first_move) if first_move else None

        # 1. Mate Threats
        if self.detect_mate_threat(
            blunderer_color,
            eval_before_cp=eval_before_cp,
            eval_after_cp=eval_after_cp,
            eval_before_mate=eval_before_mate,
            eval_after_mate=eval_after_mate,
            eval_before_score=eval_before_score,
            eval_after_score=eval_after_score,
            board_after_blunder=board,
            reply_move=first_move,
        ):
            return {
                "category": "mate",
                "badge": "Forced mate",
                "message": MATE_THREAT_MESSAGE,
                "threatMoveUci": threat_move_uci,
                "threatMoveSan": threat_move_san,
                "materialDelta": 0,
            }

        # 2. Fork Detector
        if first_move is not None and self.detect_fork(board, first_move):
            return {
                "category": "fork",
                "badge": "Allows a fork",
                "message": FORK_MESSAGE,
                "threatMoveUci": threat_move_uci,
                "threatMoveSan": threat_move_san,
                "materialDelta": 0,
            }

        # 3. Material Loss
        wins_material, material_delta = self.detect_material_loss(board, pv_moves)
        if wins_material:
            return {
                "category": "material",
                "badge": "Loses material",
                "message": MATERIAL_LOSS_MESSAGE,
                "threatMoveUci": threat_move_uci,
                "threatMoveSan": threat_move_san,
                "materialDelta": material_delta,
            }

        # 4. Fallback without spoiling the engine's best move
        fallback_message = (
            MISS_THREAT_MESSAGE if classification_type == "miss" else GENERIC_THREAT_MESSAGE
        )
        return {
            "category": "tactical",
            "badge": "Missed chance" if classification_type == "miss" else "Opponent threat",
            "message": fallback_message,
            "threatMoveUci": threat_move_uci,
            "threatMoveSan": threat_move_san,
            "materialDelta": 0,
        }


def _main() -> int:
    raw = sys.stdin.read().strip()
    if not raw:
        return 0
    payload = json.loads(raw)
    analyzer = TacticalAnalyzer()
    result = analyzer.analyze_blunder(
        payload["fenAfterBlunder"],
        payload.get("pv", []),
        eval_before_cp=payload.get("evalBeforeCp"),
        eval_after_cp=payload.get("evalAfterCp"),
        eval_before_mate=payload.get("evalBeforeMate"),
        eval_after_mate=payload.get("evalAfterMate"),
        eval_before_score=payload.get("evalBeforeScore"),
        eval_after_score=payload.get("evalAfterScore"),
        classification_type=payload.get("classificationType", "blunder"),
    )
    sys.stdout.write(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(_main())
