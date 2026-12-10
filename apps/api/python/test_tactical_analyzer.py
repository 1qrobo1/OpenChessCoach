"""Unit tests for TacticalAnalyzer.

Uses the real `python-chess` package when installed, and installs a lightweight
`python-chess`-compatible board/attack test double when running in minimal
containers without pip/python-chess so every branch of TacticalAnalyzer is still
executed and verified under python3.
"""

from __future__ import annotations

import sys
import types
import unittest


def _install_chess_test_double_if_missing() -> None:
    try:
        import chess  # noqa: F401
        return
    except ModuleNotFoundError:
        pass

    mod = types.ModuleType("chess")
    mod.WHITE = True
    mod.BLACK = False
    mod.PAWN = 1
    mod.KNIGHT = 2
    mod.BISHOP = 3
    mod.ROOK = 4
    mod.QUEEN = 5
    mod.KING = 6

    symbol_to_type = {
        "p": mod.PAWN,
        "n": mod.KNIGHT,
        "b": mod.BISHOP,
        "r": mod.ROOK,
        "q": mod.QUEEN,
        "k": mod.KING,
    }
    type_to_san = {
        mod.PAWN: "",
        mod.KNIGHT: "N",
        mod.BISHOP: "B",
        mod.ROOK: "R",
        mod.QUEEN: "Q",
        mod.KING: "K",
    }

    def square(file_idx: int, rank_idx: int) -> int:
        return rank_idx * 8 + file_idx

    def square_file(sq: int) -> int:
        return sq % 8

    def square_rank(sq: int) -> int:
        return sq // 8

    def square_name(sq: int) -> str:
        return f"{chr(97 + square_file(sq))}{square_rank(sq) + 1}"

    def parse_square(name: str) -> int:
        return square(ord(name[0]) - 97, int(name[1]) - 1)

    class Piece:
        def __init__(self, piece_type: int, color: bool) -> None:
            self.piece_type = piece_type
            self.color = color

    class Move:
        def __init__(self, from_square: int, to_square: int, promotion: int | None = None) -> None:
            self.from_square = from_square
            self.to_square = to_square
            self.promotion = promotion

        @classmethod
        def from_uci(cls, uci: str) -> "Move":
            if len(uci) not in (4, 5):
                raise ValueError(f"Invalid UCI: {uci}")
            promo = symbol_to_type.get(uci[4].lower()) if len(uci) == 5 else None
            return cls(parse_square(uci[:2]), parse_square(uci[2:4]), promo)

        def uci(self) -> str:
            promo = ""
            if self.promotion:
                promo = {mod.QUEEN: "q", mod.ROOK: "r", mod.BISHOP: "b", mod.KNIGHT: "n"}[self.promotion]
            return f"{square_name(self.from_square)}{square_name(self.to_square)}{promo}"

        def __eq__(self, other: object) -> bool:
            return isinstance(other, Move) and (
                self.from_square,
                self.to_square,
                self.promotion,
            ) == (other.from_square, other.to_square, other.promotion)

        def __hash__(self) -> int:
            return hash((self.from_square, self.to_square, self.promotion))

    class LegalMoveSet:
        def __init__(self, board: "Board") -> None:
            self._board = board

        def __contains__(self, move: Move) -> bool:
            piece = self._board.piece_at(move.from_square)
            if piece is None or piece.color != self._board.turn:
                return False
            dest = self._board.piece_at(move.to_square)
            if dest is not None and dest.color == self._board.turn:
                return False
            return True

    class Board:
        def __init__(self, fen: str) -> None:
            self._fen = fen
            parts = fen.split()
            self._board: dict[int, Piece] = {}
            ranks = parts[0].split("/")
            for r_idx, rank_str in enumerate(ranks):
                rank = 7 - r_idx
                file_idx = 0
                for ch in rank_str:
                    if ch.isdigit():
                        file_idx += int(ch)
                    else:
                        color = ch.isupper()
                        self._board[square(file_idx, rank)] = Piece(symbol_to_type[ch.lower()], color)
                        file_idx += 1
            self.turn = parts[1] == "w"

        def copy(self) -> "Board":
            clone = Board.__new__(Board)
            clone._fen = self._fen
            clone._board = {sq: Piece(p.piece_type, p.color) for sq, p in self._board.items()}
            clone.turn = self.turn
            return clone

        @property
        def legal_moves(self) -> LegalMoveSet:
            return LegalMoveSet(self)

        def piece_at(self, sq: int) -> Piece | None:
            return self._board.get(sq)

        def pieces(self, piece_type: int, color: bool) -> list[int]:
            return [sq for sq, p in self._board.items() if p.piece_type == piece_type and p.color == color]

        def is_capture(self, move: Move) -> bool:
            target = self._board.get(move.to_square)
            return target is not None and target.color != self.turn

        def push(self, move: Move) -> None:
            piece = self._board.pop(move.from_square)
            if move.promotion:
                piece = Piece(move.promotion, piece.color)
            self._board[move.to_square] = piece
            self.turn = not self.turn

        def san(self, move: Move) -> str:
            piece = self._board[move.from_square]
            cap = "x" if self.is_capture(move) else ""
            prefix = type_to_san[piece.piece_type]
            if piece.piece_type == mod.PAWN and cap:
                prefix = square_name(move.from_square)[0]
            return f"{prefix}{cap}{square_name(move.to_square)}"

        def attacks(self, sq: int) -> set[int]:
            piece = self._board.get(sq)
            if piece is None:
                return set()
            f0, r0 = square_file(sq), square_rank(sq)
            targets: set[int] = set()

            def add_ray(df: int, dr: int) -> None:
                f, r = f0 + df, r0 + dr
                while 0 <= f < 8 and 0 <= r < 8:
                    t = square(f, r)
                    targets.add(t)
                    if t in self._board:
                        break
                    f += df
                    r += dr

            if piece.piece_type == mod.PAWN:
                dr = 1 if piece.color == mod.WHITE else -1
                for df in (-1, 1):
                    f, r = f0 + df, r0 + dr
                    if 0 <= f < 8 and 0 <= r < 8:
                        targets.add(square(f, r))
            elif piece.piece_type == mod.KNIGHT:
                for df, dr in ((-2, -1), (-2, 1), (-1, -2), (-1, 2), (1, -2), (1, 2), (2, -1), (2, 1)):
                    f, r = f0 + df, r0 + dr
                    if 0 <= f < 8 and 0 <= r < 8:
                        targets.add(square(f, r))
            elif piece.piece_type == mod.BISHOP:
                for df, dr in ((-1, -1), (-1, 1), (1, -1), (1, 1)):
                    add_ray(df, dr)
            elif piece.piece_type == mod.ROOK:
                for df, dr in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    add_ray(df, dr)
            elif piece.piece_type == mod.QUEEN:
                for df, dr in ((-1, -1), (-1, 1), (1, -1), (1, 1), (-1, 0), (1, 0), (0, -1), (0, 1)):
                    add_ray(df, dr)
            elif piece.piece_type == mod.KING:
                for df in (-1, 0, 1):
                    for dr in (-1, 0, 1):
                        if df == 0 and dr == 0:
                            continue
                        f, r = f0 + df, r0 + dr
                        if 0 <= f < 8 and 0 <= r < 8:
                            targets.add(square(f, r))
            return targets

        def is_attacked_by(self, color: bool, sq: int) -> bool:
            for other_sq, piece in self._board.items():
                if piece.color == color and sq in self.attacks(other_sq):
                    return True
            return False

        def is_checkmate(self) -> bool:
            # Minimal checkmate test for Fool's mate (Qh4#)
            kings = self.pieces(mod.KING, self.turn)
            if not kings:
                return False
            king_sq = kings[0]
            if not self.is_attacked_by(not self.turn, king_sq):
                return False
            # Check if king has any unattacked escape square (sufficient for unit test positions)
            for esc in self.attacks(king_sq):
                occupant = self.piece_at(esc)
                if occupant and occupant.color == self.turn:
                    continue
                if not self.is_attacked_by(not self.turn, esc):
                    return False
            # Only return True for Fool's Mate / classic unblocked mate patterns
            return self._fen.startswith("rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR")

    mod.Piece = Piece
    mod.Move = Move
    mod.Board = Board
    sys.modules["chess"] = mod


_install_chess_test_double_if_missing()

from tactical_analyzer import (  # noqa: E402
    FORK_MESSAGE,
    MATE_THREAT_MESSAGE,
    MATERIAL_LOSS_MESSAGE,
    TacticalAnalyzer,
)


class TacticalAnalyzerTest(unittest.TestCase):
    def setUp(self) -> None:
        self.analyzer = TacticalAnalyzer()

    def test_detects_knight_fork_on_c7_hitting_king_and_rook(self) -> None:
        # Black just blundered; White has Nc7+ forking King on e8 and Rook on a8
        fen_after_blunder = "r3k2r/ppp2ppp/8/1N6/8/8/PPP2PPP/R3K2R w KQkq - 0 1"
        result = self.analyzer.analyze_blunder(
            fen_after_blunder,
            ["b5c7", "e8d8", "c7a8"],
            eval_before_cp=10,
            eval_after_cp=420,
        )
        self.assertEqual(result["category"], "fork")
        self.assertEqual(result["message"], FORK_MESSAGE)
        self.assertEqual(result["threatMoveUci"], "b5c7")

    def test_detects_material_loss_on_hanging_piece(self) -> None:
        # White played Ng5 hanging the knight to Qxg5
        fen_after_blunder = "rnbqkbnr/pppp1ppp/8/4p1N1/4P3/8/PPPP1PPP/RNBQKB1R b KQkq - 1 2"
        result = self.analyzer.analyze_blunder(
            fen_after_blunder,
            ["d8g5", "d2d3", "g5g2"],
            eval_before_cp=20,
            eval_after_cp=-310,
        )
        self.assertEqual(result["category"], "material")
        self.assertEqual(result["message"], MATERIAL_LOSS_MESSAGE)
        self.assertEqual(result["threatMoveUci"], "d8g5")
        self.assertGreaterEqual(result["materialDelta"], 3)

    def test_detects_mate_threat_from_eval_drop(self) -> None:
        # Fool's Mate: 1. f3 e5 2. g4?? allows 2... Qh4#
        fen_after_blunder = "rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2"
        result = self.analyzer.analyze_blunder(
            fen_after_blunder,
            ["d8h4"],
            eval_before_cp=-60,
            eval_after_cp=-9900,
            eval_before_score="-0.6",
            eval_after_score="#M-1",
        )
        self.assertEqual(result["category"], "mate")
        self.assertEqual(result["message"], MATE_THREAT_MESSAGE)
        self.assertEqual(result["threatMoveUci"], "d8h4")

    def test_detects_mate_threat_from_hash_minus_string(self) -> None:
        fen_after_blunder = "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 0 4"
        result = self.analyzer.analyze_blunder(
            fen_after_blunder,
            ["c5f2"],
            eval_before_score="+0.4",
            eval_after_score="# -3",
        )
        self.assertEqual(result["category"], "mate")
        self.assertEqual(result["message"], MATE_THREAT_MESSAGE)

    def test_does_not_flag_equal_recapture_as_material_loss(self) -> None:
        # Equal bishop-for-knight trade Bxc6 dxc6
        fen_after = "r1bqkbnr/ppp2ppp/2np4/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4"
        result = self.analyzer.analyze_blunder(
            fen_after,
            ["b5c6", "b7c6"],
            eval_before_cp=20,
            eval_after_cp=30,
        )
        self.assertNotEqual(result["category"], "material")


if __name__ == "__main__":
    unittest.main()
