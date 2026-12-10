#!/usr/bin/env python3
"""
Fits the PubAPI-calibrated Elo-scaled CAPS2 Accuracy model (CAPS2-GeoVol),
smooth empirical baseline accuracy curve mu_acc(R, time_class), and sigmoidal
single-game Performance Rating model for OpenChessCoach, validated via strict
19-fold LOGO CV on the 19-game Official Chess.com reference pool (38 sides).

Pure Python 3 stdlib (zero external dependencies).

Outputs:
  - packages/chess-core/src/rating/rating_params.json
  - /tmp/ml_eval/rating_parity_fixtures.json (for scripts/verify_rating_parity.mjs)
"""

import json
import math
import re
import sys
from pathlib import Path

PUBAPI_ALL_PATH = Path("/tmp/ml_eval/pubapi_accuracies.jsonl")
PUBAPI_SF14_PATH = Path("/tmp/ml_eval/pubapi_sf14_evals.jsonl")
OFFICIAL19_PATH = Path("/tmp/ml_eval/official19_evals.json")
OUT_PARAMS_PATH = Path("packages/chess-core/src/rating/rating_params.json")
OUT_FIXTURES_PATH = Path("/tmp/ml_eval/rating_parity_fixtures.json")

CAPS2_MIN_YEAR = 2023


def clamp(v: float, lo: float, hi: float) -> float:
    return lo if v < lo else (hi if v > hi else v)


def game_year(pgn: str) -> int:
    m = re.search(r'\[Date "(\d{4})', pgn or "")
    return int(m.group(1)) if m else 2024


def solve_linear_system(A, b):
    """Gaussian elimination with partial pivoting for small dense systems."""
    n = len(b)
    M = [list(map(float, row)) + [float(b[i])] for i, row in enumerate(A)]
    for col in range(n):
        pivot_row = max(range(col, n), key=lambda r: abs(M[r][col]))
        if abs(M[pivot_row][col]) < 1e-15:
            raise ValueError("Singular matrix")
        if pivot_row != col:
            M[col], M[pivot_row] = M[pivot_row], M[col]
        piv = M[col][col]
        for j in range(col, n + 1):
            M[col][j] /= piv
        for r in range(n):
            if r == col:
                continue
            factor = M[r][col]
            if factor == 0.0:
                continue
            for j in range(col, n + 1):
                M[r][j] -= factor * M[col][j]
    return [M[i][n] for i in range(n)]


def ridge_regression(rows_X, rows_y, diag_reg):
    """Solve (X^T X + diag(diag_reg)) beta = X^T y."""
    p = len(rows_X[0])
    XtX = [[0.0] * p for _ in range(p)]
    Xty = [0.0] * p
    for x, y in zip(rows_X, rows_y):
        for i in range(p):
            xi = x[i]
            Xty[i] += xi * y
            row_i = XtX[i]
            for j in range(i, p):
                row_i[j] += xi * x[j]
    for i in range(p):
        XtX[i][i] += float(diag_reg[i])
        for j in range(i + 1, p):
            XtX[j][i] = XtX[i][j]
    return solve_linear_system(XtX, Xty)


def pearson_r(a, b) -> float:
    n = len(a)
    if n < 2:
        return 0.0
    ma = sum(a) / n
    mb = sum(b) / n
    num = sum((x - ma) * (y - mb) for x, y in zip(a, b))
    da = math.sqrt(sum((x - ma) ** 2 for x in a))
    db = math.sqrt(sum((y - mb) ** 2 for y in b))
    if da < 1e-12 or db < 1e-12:
        return 0.0
    return num / (da * db)


def nelder_mead(fn, x0, step_scales, max_iter=350, tol=1e-5):
    """Pure-Python Nelder-Mead simplex optimizer."""
    n = len(x0)
    simplex = [list(x0)]
    for i in range(n):
        pt = list(x0)
        pt[i] += step_scales[i]
        simplex.append(pt)
    fvals = [fn(pt) for pt in simplex]

    for _ in range(max_iter):
        order = sorted(range(n + 1), key=lambda k: fvals[k])
        simplex = [simplex[k] for k in order]
        fvals = [fvals[k] for k in order]

        if fvals[-1] - fvals[0] < tol:
            break

        centroid = [sum(simplex[k][j] for k in range(n)) / n for j in range(n)]
        xr = [centroid[j] + 1.0 * (centroid[j] - simplex[-1][j]) for j in range(n)]
        fr = fn(xr)

        if fvals[0] <= fr < fvals[-2]:
            simplex[-1] = xr
            fvals[-1] = fr
        elif fr < fvals[0]:
            xe = [centroid[j] + 2.0 * (xr[j] - centroid[j]) for j in range(n)]
            fe = fn(xe)
            if fe < fr:
                simplex[-1] = xe
                fvals[-1] = fe
            else:
                simplex[-1] = xr
                fvals[-1] = fr
        else:
            xc = [centroid[j] + 0.5 * (simplex[-1][j] - centroid[j]) for j in range(n)]
            fc = fn(xc)
            if fc < fvals[-1]:
                simplex[-1] = xc
                fvals[-1] = fc
            else:
                best = simplex[0]
                for k in range(1, n + 1):
                    simplex[k] = [best[j] + 0.5 * (simplex[k][j] - best[j]) for j in range(n)]
                    fvals[k] = fn(simplex[k])

    return simplex[0], fvals[0]


def elo_expected_points(cp: float, elo: float, k_base: float, alpha: float) -> float:
    r = clamp(float(elo if elo is not None else 1200.0), 400.0, 2800.0)
    k = k_base * ((r / 2300.0) ** alpha)
    x = clamp(k * float(cp), -40.0, 40.0)
    return 1.0 / (1.0 + math.exp(-x))


def rolling_std(values, window: int = 4):
    """Rolling population std over up to `window` entries ending at index i."""
    out = []
    n = len(values)
    for i in range(n):
        start = max(0, i - window + 1)
        seg = values[start : i + 1]
        m = len(seg)
        if m < 2:
            out.append(0.0)
        else:
            mean = sum(seg) / m
            var = sum((v - mean) ** 2 for v in seg) / m
            out.append(math.sqrt(var))
    return out


def compute_side_accuracy(
    plies,
    color: str,
    elo: float,
    params: dict,
    fast_mode: bool = False,
) -> float:
    """
    CAPS2-GeoVol Elo-scaled accuracy:
      1. Compute Elo-adjusted Expected Points EP(cp, elo) for each ply.
      2. Compute per-move accuracy with flat shoulder d0 and Weibull decay
         100 * exp(-((delta_ep - d0) / sigma(elo))^gamma). Book & engine top
         moves score 100.
      3. Combine volatility-weighted arithmetic mean and shifted geometric mean
         (exp(mean(ln(m + geoEps))) - geoEps).
      4. Apply optional 1-PV fastModeAdjustment linear calibration.
    """
    k_base = float(params["kBase"])
    alpha_k = float(params["alpha"])
    d0 = float(params["d0"])
    sigma0 = float(params["sigma"])
    alpha_s = float(params.get("sigmaAlpha", 0.0))
    gamma = float(params["gamma"])
    geo_eps = float(params["geoEps"])
    w_vol = float(params["wVol"])
    vol_floor = float(params["volFloor"])
    vol_window = int(params.get("volWindow", 4))
    mate_drop_floor = float(params.get("mateDropFloor", 0.08))
    include_book_as_100 = bool(params.get("includeBookAs100", True))

    r = clamp(float(elo if elo is not None else 1200.0), 400.0, 2800.0)
    sigma = max(0.005, sigma0 * ((r / 2300.0) ** alpha_s))
    sign = 1.0 if color == "w" else -1.0

    ep_series = [elo_expected_points(p["beforeCp"], r, k_base, alpha_k) for p in plies]
    if plies:
        ep_series.append(elo_expected_points(plies[-1]["afterCp"], r, k_base, alpha_k))
    vol_series = rolling_std(ep_series, window=vol_window)

    move_accs = []
    weights = []

    for idx, p in enumerate(plies):
        if p["color"] != color:
            continue
        is_book = bool(p.get("isBook", False))
        if is_book and not include_book_as_100:
            continue

        w = max(vol_floor, vol_series[idx + 1] if (idx + 1) < len(vol_series) else vol_floor)
        if is_book or bool(p.get("isTop", False)):
            m_acc = 100.0
        else:
            before_cp = float(p["beforeCp"]) * sign
            after_cp = float(p["afterCp"]) * sign
            ep_before = elo_expected_points(before_cp, r, k_base, alpha_k)
            ep_after = elo_expected_points(after_cp, r, k_base, alpha_k)
            delta_ep = max(0.0, ep_before - ep_after)
            if before_cp >= 9000.0 and after_cp < 9000.0:
                delta_ep = max(delta_ep, mate_drop_floor)
            if delta_ep <= d0:
                m_acc = 100.0
            else:
                m_acc = 100.0 * math.exp(-(((delta_ep - d0) / sigma) ** gamma))
            m_acc = clamp(m_acc, 0.0, 100.0)

        move_accs.append(m_acc)
        weights.append(w)

    if not move_accs:
        return 100.0

    w_sum = sum(weights)
    vol_mean = sum(a * w for a, w in zip(move_accs, weights)) / w_sum if w_sum > 0 else (sum(move_accs) / len(move_accs))
    log_sum = sum(math.log(max(geo_eps, a + geo_eps)) for a in move_accs)
    geo_mean = math.exp(log_sum / len(move_accs)) - geo_eps

    raw = w_vol * vol_mean + (1.0 - w_vol) * geo_mean

    if fast_mode:
        fm = params.get("fastModeAdjustment") or {}
        raw = raw * float(fm.get("scale", 1.0)) + float(fm.get("bias", 0.0))

    return clamp(raw, 0.0, 100.0)


def fit_baseline_curve(all_pubapi_games):
    """
    Fit smooth empirical baseline accuracy mu_acc(R, time_class) across >=2023
    CAPS2 PubAPI games.
    Model: mu(R, tc) = c0 + c1*z + c2*z^2 + c3*z^3 + tc_offset[tc] + tc_slope[tc]*z
    where z = (clamp(R, 400, 2800) - 1500) / 1000.
    """
    time_classes = ("rapid", "blitz", "bullet", "daily")
    rows_X = []
    rows_y = []

    for g in all_pubapi_games:
        tc = g.get("time_class", "rapid")
        if tc not in time_classes:
            tc = "rapid"
        for side_key in ("white", "black"):
            s = g[side_key]
            r = clamp(float(s["rating"]), 400.0, 2800.0)
            acc = float(s["accuracy"])
            z = (r - 1500.0) / 1000.0
            feat = [1.0, z, z * z, z * z * z]
            for t in ("blitz", "bullet", "daily"):
                ind = 1.0 if tc == t else 0.0
                feat.append(ind)
                feat.append(ind * z)
            rows_X.append(feat)
            rows_y.append(acc)

    reg = [0.0, 1e-4, 1e-2, 5e-2, 1e-3, 1e-2, 1e-3, 1e-2, 1e-3, 1e-2]
    coef = ridge_regression(rows_X, rows_y, reg)
    preds = [sum(c * v for c, v in zip(coef, x)) for x in rows_X]
    mae = sum(abs(y - p) for y, p in zip(rows_y, preds)) / len(rows_y)

    return {
        "eloMin": 400,
        "eloMax": 2800,
        "eloCenter": 1500,
        "eloScale": 1000,
        "poly": [float(coef[0]), float(coef[1]), float(coef[2]), float(coef[3])],
        "timeClassOffsets": {
            "rapid": {"offset": 0.0, "slope": 0.0},
            "blitz": {"offset": float(coef[4]), "slope": float(coef[5])},
            "bullet": {"offset": float(coef[6]), "slope": float(coef[7])},
            "daily": {"offset": float(coef[8]), "slope": float(coef[9])},
        },
        "fitSides": len(rows_y),
        "fitMae": round(mae, 3),
    }


def eval_baseline(elo: float, time_class: str, baseline: dict) -> float:
    r = clamp(float(elo if elo is not None else 1200.0), float(baseline["eloMin"]), float(baseline["eloMax"]))
    z = (r - float(baseline["eloCenter"])) / float(baseline["eloScale"])
    c0, c1, c2, c3 = baseline["poly"]
    tc = str(time_class or "rapid").lower()
    tc_cfg = baseline["timeClassOffsets"].get(tc) or baseline["timeClassOffsets"]["rapid"]
    val = c0 + c1 * z + c2 * z * z + c3 * z * z * z + float(tc_cfg["offset"]) + float(tc_cfg["slope"]) * z
    return clamp(val, 20.0, 99.0)


def fit_caps2_accuracy(pubapi_eval_games):
    """
    Fit CAPS2-GeoVol parameters strictly on >=2023 PubAPI depth-14 games
    (zero leakage from the 19 official reference games).
    """
    sides = []
    for g in pubapi_eval_games:
        plies = g["plies"]
        for color, skey in (("w", "white"), ("b", "black")):
            sides.append((plies, color, float(g[skey]["rating"]), float(g[skey]["accuracy"]), g["bracket"]))

    bounds = [
        (0.0012, 0.0090),  # kBase
        (-0.40, 0.60),     # alpha
        (0.0, 0.035),      # d0
        (0.025, 0.30),     # sigma
        (-0.35, 0.35),     # sigmaAlpha
        (0.55, 2.20),      # gamma
        (1.0, 32.0),       # geoEps
        (0.0, 0.85),       # wVol
        (0.02, 0.45),      # volFloor
        (0.02, 0.25),      # mateDropFloor
    ]

    def unpack(x):
        xc = [clamp(x[i], bounds[i][0], bounds[i][1]) for i in range(len(bounds))]
        return {
            "kBase": float(xc[0]),
            "alpha": float(xc[1]),
            "d0": float(xc[2]),
            "sigma": float(xc[3]),
            "sigmaAlpha": float(xc[4]),
            "gamma": float(xc[5]),
            "geoEps": float(xc[6]),
            "wVol": float(xc[7]),
            "volFloor": float(xc[8]),
            "volWindow": 4,
            "mateDropFloor": float(xc[9]),
            "includeBookAs100": True,
        }

    def loss_fn(x):
        penalty = 0.0
        xc = []
        for i in range(len(bounds)):
            v = clamp(x[i], bounds[i][0], bounds[i][1])
            if v != x[i]:
                penalty += ((x[i] - v) / max(1e-6, bounds[i][1] - bounds[i][0])) ** 2 * 40.0
            xc.append(v)
        params = unpack(xc)
        abs_sum = 0.0
        sq_sum = 0.0
        n = len(sides)
        for plies, color, elo, target, _ in sides:
            err = compute_side_accuracy(plies, color, elo, params, fast_mode=False) - target
            abs_sum += abs(err)
            sq_sum += err * err
        mae = abs_sum / n
        rmse = math.sqrt(sq_sum / n)
        return 0.65 * mae + 0.35 * rmse + penalty

    starts = [
        [0.0025, -0.10, 0.008, 0.070, 0.0, 1.00, 12.0, 0.18, 0.20, 0.08],
        [0.0034, 0.05, 0.004, 0.095, -0.05, 1.30, 15.0, 0.35, 0.14, 0.10],
    ]
    step_scales = [0.0006, 0.10, 0.005, 0.02, 0.08, 0.22, 4.0, 0.14, 0.06, 0.04]

    best_x = starts[0]
    best_val = float("inf")
    for s in starts:
        x_opt, val = nelder_mead(loss_fn, s, step_scales, max_iter=360, tol=1e-4)
        if val < best_val:
            best_val = val
            best_x = x_opt

    fine_steps = [s * 0.25 for s in step_scales]
    best_x, _ = nelder_mead(loss_fn, best_x, fine_steps, max_iter=300, tol=1e-5)
    params = unpack(best_x)

    preds = [compute_side_accuracy(p, c, elo, params) for p, c, elo, _, _ in sides]
    targets = [t for _, _, _, t, _ in sides]
    mae = sum(abs(p - t) for p, t in zip(preds, targets)) / len(targets)
    rmse = math.sqrt(sum((p - t) ** 2 for p, t in zip(preds, targets)) / len(targets))
    r = pearson_r(preds, targets)

    by_b = {}
    for (p, c, elo, target, b), pred in zip(sides, preds):
        by_b.setdefault(b, []).append((target, pred))
    bracket_metrics = {}
    for b, pairs in sorted(by_b.items()):
        t_arr = [x[0] for x in pairs]
        p_arr = [x[1] for x in pairs]
        bracket_metrics[b] = {
            "sides": len(pairs),
            "mae": round(sum(abs(p - t) for p, t in zip(p_arr, t_arr)) / len(pairs), 3),
            "bias": round(sum(p - t for p, t in zip(p_arr, t_arr)) / len(pairs), 3),
            "r": round(pearson_r(p_arr, t_arr), 4),
        }

    return params, {"mae": mae, "rmse": rmse, "r": r, "brackets": bracket_metrics}


def evaluate_accuracy_on_official19(official_games, params, use_1pv: bool = False):
    preds = []
    targets = []
    per_side = []
    for g in official_games:
        plies = g["plies_1pv"] if use_1pv else g["plies_mpv3"]
        for color, skey in (("w", "white"), ("b", "black")):
            elo = float(g[skey]["rating"])
            target = float(g[skey]["accuracy"])
            pred = compute_side_accuracy(plies, color, elo, params, fast_mode=use_1pv)
            preds.append(pred)
            targets.append(target)
            per_side.append({
                "gameNum": g["gameNum"],
                "color": color,
                "elo": elo,
                "target": target,
                "pred": pred,
                "err": pred - target,
            })
    n = len(preds)
    mae = sum(abs(p - t) for p, t in zip(preds, targets)) / n
    bias = sum(p - t for p, t in zip(preds, targets)) / n
    rmse = math.sqrt(sum((p - t) ** 2 for p, t in zip(preds, targets)) / n)
    return {
        "mae": mae,
        "bias": bias,
        "rmse": rmse,
        "r": pearson_r(preds, targets),
        "per_side": per_side,
    }


def result_for_side(result_str: str, color: str) -> float:
    r = str(result_str or "").strip()
    if r == "1-0":
        return 1.0 if color == "w" else -1.0
    if r == "0-1":
        return 1.0 if color == "b" else -1.0
    return 0.0


def compute_game_rating_raw(
    accuracy: float,
    player_elo: float,
    opponent_elo: float,
    result_num: float,
    time_class: str,
    baseline: dict,
    gr_params: dict,
) -> float:
    """
    Sigmoidal single-game Performance Rating anchored to empirical baseline
    mu_acc(player_elo, time_class):
      R_hat = R_player + beta0 + amp * tanh((Acc - mu - accShift) / accScale)
              + betaOpp * (R_opp - R_player) + betaRes * Result
    clamped to [R_player - clampDelta, R_player + clampDelta] and [minRating, maxRating].
    """
    r_p = float(player_elo if player_elo is not None else 1200.0)
    r_o = float(opponent_elo if opponent_elo is not None else r_p)
    mu = eval_baseline(r_p, time_class, baseline)
    acc_diff = float(accuracy) - mu
    opp_diff = r_o - r_p
    amp = float(gr_params["amp"])
    acc_shift = float(gr_params["accShift"])
    acc_scale = max(1.0, float(gr_params["accScale"]))
    pred = (
        r_p
        + float(gr_params["beta0"])
        + amp * math.tanh((acc_diff - acc_shift) / acc_scale)
        + float(gr_params["betaOpp"]) * opp_diff
        + float(gr_params["betaRes"]) * float(result_num)
    )
    clamp_delta = float(gr_params.get("clampDelta", 850.0))
    pred = clamp(pred, r_p - clamp_delta, r_p + clamp_delta)
    pred = clamp(pred, float(gr_params.get("minRating", 100.0)), float(gr_params.get("maxRating", 3500.0)))
    return pred


def fit_game_rating_logo_cv(official_games, acc_params, baseline):
    """
    Fit sigmoidal Game Rating mapping with strict 19-fold Leave-One-Game-Out CV.
    Fits on official (Accuracy -> Game Rating) pairs so engine depth-14 noise does
    not distort the sign of Result/Opponent coefficients, and evaluates LOGO CV
    on BOTH official accuracy and end-to-end predicted accuracy.
    """
    rows = []
    for g in official_games:
        plies = g["plies_mpv3"]
        for color, skey, okey in (("w", "white", "black"), ("b", "black", "white")):
            r_p = float(g[skey]["rating"])
            r_o = float(g[okey]["rating"])
            acc_pred = compute_side_accuracy(plies, color, r_p, acc_params, fast_mode=False)
            acc_true = float(g[skey]["accuracy"])
            mu = eval_baseline(r_p, g["time_class"], baseline)
            res_num = result_for_side(g["result"], color)
            target_gr = float(g[skey]["gameRating"])
            rows.append({
                "gameNum": g["gameNum"],
                "color": color,
                "r_p": r_p,
                "r_o": r_o,
                "acc_pred": acc_pred,
                "acc_true": acc_true,
                "mu": mu,
                "res_num": res_num,
                "target_gr": target_gr,
                "time_class": g["time_class"],
            })

    bounds = [
        (-150.0, 150.0),   # beta0
        (500.0, 1050.0),   # amp
        (-10.0, 10.0),     # accShift
        (6.0, 22.0),       # accScale
        (0.0, 0.65),       # betaOpp
        (0.0, 100.0),      # betaRes
    ]

    def unpack_gr(x):
        xc = [clamp(x[i], bounds[i][0], bounds[i][1]) for i in range(len(bounds))]
        return {
            "beta0": float(xc[0]),
            "amp": float(xc[1]),
            "accShift": float(xc[2]),
            "accScale": float(xc[3]),
            "betaOpp": float(xc[4]),
            "betaRes": float(xc[5]),
            "clampDelta": 850.0,
            "roundStep": 50,
            "minRating": 100.0,
            "maxRating": 3500.0,
        }

    def fit_on_subset(sub_rows):
        def loss(x):
            pen = 0.0
            xc = []
            for i, (lo, hi) in enumerate(bounds):
                v = clamp(x[i], lo, hi)
                if v != x[i]:
                    pen += ((x[i] - v) / max(1e-6, hi - lo)) ** 2 * 200.0
                xc.append(v)
            cfg = unpack_gr(xc)
            reg = (
                (xc[0] / 180.0) ** 2
                + ((xc[1] - 800.0) / 300.0) ** 2
                + (xc[2] / 10.0) ** 2
                + ((xc[3] - 14.0) / 8.0) ** 2
                + ((xc[4] - 0.35) / 0.35) ** 2
                + ((xc[5] - 30.0) / 60.0) ** 2
            ) * 2.0
            mae = sum(
                abs(compute_game_rating_raw(r["acc_true"], r["r_p"], r["r_o"], r["res_num"], r["time_class"], baseline, cfg) - r["target_gr"])
                for r in sub_rows
            ) / len(sub_rows)
            return mae + reg + pen

        x0 = [20.0, 820.0, -1.5, 14.5, 0.35, 25.0]
        steps = [25.0, 80.0, 2.5, 2.5, 0.12, 15.0]
        xo, _ = nelder_mead(loss, x0, steps, max_iter=320, tol=1e-4)
        return unpack_gr(xo)

    oof_true_raw, oof_true_rnd = [], []
    oof_pred_raw, oof_pred_rnd = [], []
    targets = []
    per_side_cv = []
    for hold_g in sorted({r["gameNum"] for r in rows}):
        tr = [r for r in rows if r["gameNum"] != hold_g]
        te = [r for r in rows if r["gameNum"] == hold_g]
        gr_fold = fit_on_subset(tr)
        for r in te:
            raw_t = compute_game_rating_raw(r["acc_true"], r["r_p"], r["r_o"], r["res_num"], r["time_class"], baseline, gr_fold)
            rnd_t = round(raw_t / 50.0) * 50.0
            raw_p = compute_game_rating_raw(r["acc_pred"], r["r_p"], r["r_o"], r["res_num"], r["time_class"], baseline, gr_fold)
            rnd_p = round(raw_p / 50.0) * 50.0
            oof_true_raw.append(raw_t)
            oof_true_rnd.append(rnd_t)
            oof_pred_raw.append(raw_p)
            oof_pred_rnd.append(rnd_p)
            targets.append(r["target_gr"])
            per_side_cv.append({
                "gameNum": r["gameNum"],
                "color": r["color"],
                "r_p": r["r_p"],
                "acc_true": r["acc_true"],
                "acc_pred": r["acc_pred"],
                "mu": r["mu"],
                "target": r["target_gr"],
                "pred_from_true_rnd": rnd_t,
                "pred_from_est_rnd": rnd_p,
                "err_true": rnd_t - r["target_gr"],
                "err_est": rnd_p - r["target_gr"],
            })

    full_gr = fit_on_subset(rows)
    n = len(targets)
    return full_gr, {
        "logo_mae_true_raw": sum(abs(p - t) for p, t in zip(oof_true_raw, targets)) / n,
        "logo_mae_true_rounded": sum(abs(p - t) for p, t in zip(oof_true_rnd, targets)) / n,
        "logo_r_true_rounded": pearson_r(oof_true_rnd, targets),
        "logo_mae_est_raw": sum(abs(p - t) for p, t in zip(oof_pred_raw, targets)) / n,
        "logo_mae_est_rounded": sum(abs(p - t) for p, t in zip(oof_pred_rnd, targets)) / n,
        "logo_r_est_rounded": pearson_r(oof_pred_rnd, targets),
        "per_side": per_side_cv,
    }


def main():
    for path in (PUBAPI_ALL_PATH, PUBAPI_SF14_PATH, OFFICIAL19_PATH):
        if not path.exists():
            print(f"Missing {path}", file=sys.stderr)
            sys.exit(1)

    all_pubapi_raw = [json.loads(line) for line in PUBAPI_ALL_PATH.read_text(encoding="utf-8").splitlines() if line.strip()]
    sf14_pubapi_raw = [json.loads(line) for line in PUBAPI_SF14_PATH.read_text(encoding="utf-8").splitlines() if line.strip()]
    official_data = json.loads(OFFICIAL19_PATH.read_text(encoding="utf-8"))
    official_games = official_data["games"]

    # Filter strictly to >= 2023 pure CAPS2 games (exclude legacy 2020-2021 CAPS1 records)
    year_by_id = {g["game_id"]: game_year(g.get("pgn", "")) for g in all_pubapi_raw}
    all_pubapi = [g for g in all_pubapi_raw if game_year(g.get("pgn", "")) >= CAPS2_MIN_YEAR]
    sf14_pubapi = [g for g in sf14_pubapi_raw if year_by_id.get(g["game_id"], 2024) >= CAPS2_MIN_YEAR]

    print(f"[load] PubAPI >={CAPS2_MIN_YEAR} CAPS2: {len(all_pubapi)}/{len(all_pubapi_raw)} games ({len(all_pubapi)*2} sides)")
    print(f"[load] PubAPI SF14 >={CAPS2_MIN_YEAR}: {len(sf14_pubapi)}/{len(sf14_pubapi_raw)} games ({len(sf14_pubapi)*2} sides)")
    print(f"[load] Official19: {len(official_games)} games ({len(official_games)*2} sides)")

    # 1. Fit smooth empirical baseline mu_acc(R, time_class) on all >=2023 PubAPI games
    baseline = fit_baseline_curve(all_pubapi)
    print(f"[baseline] Fit on {baseline['fitSides']} sides, MAE={baseline['fitMae']:.2f} pp")
    for elo_check in (600, 1000, 1200, 1600, 2000, 2500):
        vals = " ".join(f"{tc}:{eval_baseline(elo_check, tc, baseline):.1f}" for tc in ("rapid", "blitz", "bullet", "daily"))
        print(f"  Elo {elo_check:4d} -> {vals}")

    # 2. Fit CAPS2-GeoVol accuracy model strictly on >=2023 PubAPI SF14 subset
    best_params, pub_m = fit_caps2_accuracy(sf14_pubapi)
    off_m = evaluate_accuracy_on_official19(official_games, best_params, use_1pv=False)
    print(
        f"\n[caps2-geovol] PubAPI-{len(sf14_pubapi)*2}: MAE={pub_m['mae']:.3f} RMSE={pub_m['rmse']:.3f} r={pub_m['r']:.4f}"
    )
    print(
        f"[caps2-geovol] Official19 (zero-shot): MAE={off_m['mae']:.3f} bias={off_m['bias']:+.3f} "
        f"RMSE={off_m['rmse']:.3f} r={off_m['r']:.4f}"
    )
    print("[caps2-geovol] Parameters:")
    print(" ", json.dumps({k: round(v, 6) if isinstance(v, float) else v for k, v in best_params.items()}))
    print("[caps2-geovol] PubAPI bracket breakdown:")
    for b, m in pub_m["brackets"].items():
        print(f"  {b:10s}: sides={m['sides']:3d} MAE={m['mae']:.3f} bias={m['bias']:+.3f} r={m['r']:.4f}")

    # 3. Fit Fast-Mode (1-PV) adjustment using paired 1-PV vs MultiPV=3 on Official19
    mpv3_preds = []
    onepv_preds = []
    for g in official_games:
        for color, skey in (("w", "white"), ("b", "black")):
            elo = float(g[skey]["rating"])
            mpv3_preds.append(compute_side_accuracy(g["plies_mpv3"], color, elo, best_params, fast_mode=False))
            onepv_preds.append(compute_side_accuracy(g["plies_1pv"], color, elo, best_params, fast_mode=False))
    X_fm = [[p, 1.0] for p in onepv_preds]
    fm_scale, fm_bias = ridge_regression(X_fm, mpv3_preds, [1e-6, 1e-6])
    best_params["fastModeAdjustment"] = {
        "scale": float(fm_scale),
        "bias": float(fm_bias),
    }

    off_1pv = evaluate_accuracy_on_official19(official_games, best_params, use_1pv=True)
    print(
        f"\n[caps2 fastMode 1-PV] scale={fm_scale:.5f} bias={fm_bias:+.4f} | "
        f"Official19 1-PV MAE={off_1pv['mae']:.3f} bias={off_1pv['bias']:+.3f} r={off_1pv['r']:.4f}"
    )

    # 4. Fit single-game sigmoidal Game Rating with strict 19-fold LOGO CV
    gr_params, gr_cv = fit_game_rating_logo_cv(official_games, best_params, baseline)
    print(
        f"\n[gameRating 19-fold LOGO CV (official acc)] MAE(raw)={gr_cv['logo_mae_true_raw']:.2f} Elo "
        f"MAE(rounded-50)={gr_cv['logo_mae_true_rounded']:.2f} Elo | Pearson r={gr_cv['logo_r_true_rounded']:.4f}"
    )
    print(
        f"[gameRating 19-fold LOGO CV (predicted acc)] MAE(raw)={gr_cv['logo_mae_est_raw']:.2f} Elo "
        f"MAE(rounded-50)={gr_cv['logo_mae_est_rounded']:.2f} Elo | Pearson r={gr_cv['logo_r_est_rounded']:.4f}"
    )
    print(
        f"  beta0={gr_params['beta0']:+.2f}, amp={gr_params['amp']:.2f}, accShift={gr_params['accShift']:+.2f}, "
        f"accScale={gr_params['accScale']:.2f}, betaOpp={gr_params['betaOpp']:+.3f}, betaRes={gr_params['betaRes']:+.2f}"
    )

    # 5. Export pure-JS rating_params.json
    OUT_PARAMS_PATH.parent.mkdir(parents=True, exist_ok=True)
    export_payload = {
        "version": "2.0.0",
        "model": "caps2-geovol-tanh",
        "accuracy": best_params,
        "baseline": baseline,
        "gameRating": gr_params,
        "validation": {
            "pubapiCaps2MinYear": CAPS2_MIN_YEAR,
            "pubapiTotalGames": len(all_pubapi),
            "pubapiEvaluatedGames": len(sf14_pubapi),
            "pubapiAccuracyMae": round(pub_m["mae"], 3),
            "pubapiAccuracyPearsonR": round(pub_m["r"], 4),
            "official19AccuracyMae": round(off_m["mae"], 3),
            "official19AccuracyPearsonR": round(off_m["r"], 4),
            "official19FastModeAccuracyMae": round(off_1pv["mae"], 3),
            "official19FastModeAccuracyPearsonR": round(off_1pv["r"], 4),
            "official19GameRatingLogoMaeFromOfficialAcc": round(gr_cv["logo_mae_true_rounded"], 2),
            "official19GameRatingLogoPearsonRFromOfficialAcc": round(gr_cv["logo_r_true_rounded"], 4),
            "official19GameRatingLogoMaeEndToEnd": round(gr_cv["logo_mae_est_rounded"], 2),
            "official19GameRatingLogoPearsonREndToEnd": round(gr_cv["logo_r_est_rounded"], 4),
        },
    }
    OUT_PARAMS_PATH.write_text(json.dumps(export_payload, indent=2) + "\n", encoding="utf-8")
    print(f"\n[export] Wrote {OUT_PARAMS_PATH}")

    # 6. Export Python parity fixtures (all 38 official sides Standard+Fast + 100 sampled PubAPI games)
    official_fixtures = []
    for g in official_games:
        for mode_name, plies, is_fast in (("standard", g["plies_mpv3"], False), ("fast", g["plies_1pv"], True)):
            for color, skey, okey in (("w", "white", "black"), ("b", "black", "white")):
                r_p = float(g[skey]["rating"])
                r_o = float(g[okey]["rating"])
                acc = compute_side_accuracy(plies, color, r_p, best_params, fast_mode=is_fast)
                res_num = result_for_side(g["result"], color)
                gr_raw = compute_game_rating_raw(acc, r_p, r_o, res_num, g["time_class"], baseline, gr_params)
                gr_rnd = round(gr_raw / 50.0) * 50.0
                official_fixtures.append({
                    "id": f"official-{g['gameNum']}-{color}-{mode_name}",
                    "mode": mode_name,
                    "fastMode": is_fast,
                    "color": color,
                    "playerElo": r_p,
                    "opponentElo": r_o,
                    "result": g["result"],
                    "timeClass": g["time_class"],
                    "plies": plies,
                    "pyAccuracy": acc,
                    "pyGameRatingRaw": gr_raw,
                    "pyGameRating": gr_rnd,
                    "officialAccuracy": g[skey]["accuracy"],
                    "officialGameRating": g[skey]["gameRating"],
                })

    pubapi_fixtures = []
    sample_step = max(1, len(sf14_pubapi) // 100)
    for g in sf14_pubapi[::sample_step][:100]:
        for color, skey, okey in (("w", "white", "black"), ("b", "black", "white")):
            r_p = float(g[skey]["rating"])
            r_o = float(g[okey]["rating"])
            acc = compute_side_accuracy(g["plies"], color, r_p, best_params, fast_mode=False)
            res_num = result_for_side(g["result"], color)
            gr_raw = compute_game_rating_raw(acc, r_p, r_o, res_num, g["time_class"], baseline, gr_params)
            gr_rnd = round(gr_raw / 50.0) * 50.0
            pubapi_fixtures.append({
                "id": f"pubapi-{g['game_id']}-{color}",
                "fastMode": False,
                "color": color,
                "playerElo": r_p,
                "opponentElo": r_o,
                "result": g["result"],
                "timeClass": g["time_class"],
                "plies": g["plies"],
                "pyAccuracy": acc,
                "pyGameRatingRaw": gr_raw,
                "pyGameRating": gr_rnd,
            })

    OUT_FIXTURES_PATH.write_text(
        json.dumps({"official": official_fixtures, "pubapi": pubapi_fixtures}),
        encoding="utf-8",
    )
    print(f"[export] Wrote parity fixtures ({len(official_fixtures)} official + {len(pubapi_fixtures)} pubapi) to {OUT_FIXTURES_PATH}")


if __name__ == "__main__":
    main()
