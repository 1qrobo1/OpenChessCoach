import { useMemo, useState } from 'react';
import { Activity, ArrowUpRight, Settings2, Swords, TrendingUp, UserRound } from 'lucide-react';
import {
  PLAYER_PROVIDERS, PLAYER_RANGES, PLAYER_TIME_CONTROLS,
  accountSummary, buildPlayerGames, colorBreakdown, formatAccountDate, formatRatingDate,
  openingBreakdown, phaseBreakdown, ratingEstimate, ratingSeries
} from '../state/player-account.js';
import {
  RATING_ESTIMATE_MIN_POINTS, RATING_HISTORY_RANGES, RATING_TIME_CONTROLS, accountTagLabel, historyStats,
  lichessHistoryNotice, timeControlLabel
} from '../state/rating.js';
import { TrainingAccountScope } from '../components/training-account-scope.jsx';
import { singleTrainingAccountForEstimate } from '../state/training-accounts.js';

const providerLabel = (id) => PLAYER_PROVIDERS.find((provider) => provider.id === id)?.label || id;

function samplePoints(points = [], limit = 420) {
  if (points.length <= limit) return points;
  const step = (points.length - 1) / (limit - 1);
  return Array.from({ length: limit }, (_, index) => points[Math.round(index * step)]);
}

function RatingChart({ points, estimate, label = 'Rating history', totalPoints = points.length }) {
  const width = 900;
  const height = 320;
  const pad = { left: 58, right: 28, top: 24, bottom: 46 };
  const allRatings = points.flatMap((point) => [point.rating]);
  if (estimate) allRatings.push(...estimate.points.flatMap((point) => [point.lower, point.upper]));
  const rawMin = Math.min(...allRatings);
  const rawMax = Math.max(...allRatings);
  const padding = Math.max(45, (rawMax - rawMin) * 0.15);
  const minRating = Math.floor((rawMin - padding) / 50) * 50;
  const maxRating = Math.ceil((rawMax + padding) / 50) * 50;
  const firstDate = points[0].date;
  const lastDate = points[points.length - 1].date;
  const dateSpan = Math.max(1, lastDate - firstDate);
  const x = (date) => firstDate === lastDate
    ? pad.left + (width - pad.left - pad.right) / 2
    : pad.left + (date - firstDate) / dateSpan * (width - pad.left - pad.right);
  const y = (rating) => height - pad.bottom - (rating - minRating) / Math.max(1, maxRating - minRating) * (height - pad.top - pad.bottom);
  const line = points.map((point) => `${x(point.date)},${y(point.rating)}`).join(' ');
  const fitted = estimate ? estimate.points.map((point) => `${x(point.date)},${y(point.fitted)}`).join(' ') : '';
  const upper = estimate ? estimate.points.map((point) => `${x(point.date)},${y(point.upper)}`).join(' ') : '';
  const lower = estimate ? estimate.points.map((point) => `${x(point.date)},${y(point.lower)}`).join(' ') : '';
  const band = estimate
    ? [...estimate.points.map((point) => `${x(point.date)},${y(point.upper)}`), ...estimate.points.slice().reverse().map((point) => `${x(point.date)},${y(point.lower)}`)].join(' ')
    : '';
  const ticks = [0, 1, 2, 3].map((index) => minRating + (maxRating - minRating) * index / 3);
  const latest = points[points.length - 1];
  return <div className="account-chart">
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${label}: ${totalPoints} rating points${points.length < totalPoints ? ` (${points.length} shown)` : ''}. Latest rating ${latest.rating}.`}>
      <title>{`${label} from ${formatRatingDate(firstDate)} to ${formatRatingDate(lastDate)}`}</title>
      {ticks.map((tick) => <g key={tick}>
        <line className="account-chart-grid" x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} />
        <text className="account-chart-axis" x={pad.left - 12} y={y(tick) + 4} textAnchor="end">{Math.round(tick)}</text>
      </g>)}
      {estimate && <>
        <polygon className="account-chart-band" points={band} />
        <polyline className="account-chart-band-edge" points={upper} />
        <polyline className="account-chart-band-edge" points={lower} />
        <polyline className="account-chart-fit" points={fitted} />
      </>}
      {points.length > 1 && <polyline className="account-chart-line" points={line} />}
      {points.map((point, index) => <circle
        key={`${point.date}-${point.gameId || index}`}
        className={`account-chart-point ${point.result || 'unknown'}`}
        cx={x(point.date)}
        cy={y(point.rating)}
        r="5"
      ><title>{`${formatRatingDate(point.date)} · ${point.rating}${point.username ? ` · ${point.username}` : ''}${point.title ? ` · ${point.title}` : ''}`}</title></circle>)}
      <text className="account-chart-axis" x={pad.left} y={height - 14}>{formatRatingDate(firstDate)}</text>
      <text className="account-chart-axis" x={width - pad.right} y={height - 14} textAnchor="end">{formatRatingDate(lastDate)}</text>
    </svg>
  </div>;
}

function StatTile({ label, value, note, empty = false }) {
  return <article className="account-stat">
    <span className="account-stat-label">{label}</span>
    <strong className={empty ? 'is-empty' : ''}>{value}</strong>
    <p>{note}</p>
  </article>;
}

function AccountRatingSection({ accountSync, onOpenSettings }) {
  const settings = accountSync?.settings || { accounts: [], timeControl: 'rapid' };
  const rows = accountSync?.rows || [];
  const selected = rows.find((row) => row.primary) || rows[0] || null;
  const timeControl = settings.timeControl || 'rapid';
  const controlLabel = timeControlLabel(timeControl);
  const [historyRange, setHistoryRange] = useState('all');
  const points = selected && accountSync?.accountHistory ? accountSync.accountHistory(selected.id, timeControl, { range: historyRange }) : [];
  const stats = useMemo(() => historyStats(points), [points]);
  const chartPoints = useMemo(() => samplePoints(points), [points]);
  const estimate = useMemo(() => ratingEstimate(points), [points]);
  const source = selected?.provider === 'chesscom' ? 'Chess.com monthly game archives' : selected?.provider === 'lichess' ? 'Lichess rating history' : '';
  const historyNotice = selected ? lichessHistoryNotice(selected.entry, timeControl) : '';
  const coverage = selected && accountSync?.historyCoverage ? accountSync.historyCoverage(selected.id) : null;
  const historyState = selected?.status?.historyState || 'idle';
  const historyProgress = selected?.status?.historyProgress || null;
  const historyError = selected?.status?.historyError || '';
  const now = accountSync?.now || Date.now();
  const historyWait = Math.max(0, Math.ceil(((Number(selected?.status?.nextRetryAt) || 0) - now) / 1000));
  const canLoadOlder = selected?.provider === 'chesscom' && coverage && (!coverage.known || coverage.hasOlder);
  const rangeLabel = RATING_HISTORY_RANGES.find((range) => range.id === historyRange)?.label || 'Last 24 months';
  return <section className="panel account-live" data-testid="account-live" aria-labelledby="account-live-title">
    <div className="account-section-head account-live-head">
      <div>
        <span className="eyebrow">Synced account · read-only public profile</span>
        <h2 id="account-live-title">{selected ? `${selected.label} rating` : 'Account rating'}{selected?.tag && <span className={`account-tag-badge ${selected.tag}`}>{accountTagLabel(selected.tag)}</span>}</h2>
        <p>{selected ? `${selected.providerLabel} @${selected.username} · ${source || 'public rating data'}` : 'Connect a public username to read an account rating. Local reviewed-game stats stay in their own section below.'}</p>
      </div>
      <div className="account-live-selectors">
        <label>Primary account
          <span className="account-selector-line">
            <select
              value={selected?.id || ''}
              onChange={(event) => accountSync?.setPrimary(event.target.value)}
              disabled={!rows.length}
              data-testid="account-selector"
            >
              {!rows.length && <option value="">No accounts</option>}
              {rows.map((row) => <option value={row.id} key={row.id}>{row.tag ? `${accountTagLabel(row.tag)} · ` : ''}{row.label} · {row.providerLabel} (@{row.username})</option>)}
            </select>
            {selected?.tag && <span className={`account-tag-badge ${selected.tag}`}>{accountTagLabel(selected.tag)}</span>}
          </span>
        </label>
        <label>Time control
          <select value={timeControl} onChange={(event) => accountSync?.setTimeControl(event.target.value)} data-testid="account-time-control">
            {RATING_TIME_CONTROLS.map((control) => <option value={control} key={control}>{timeControlLabel(control)}</option>)}
          </select>
        </label>
        <label>History
          <select value={historyRange} onChange={(event) => setHistoryRange(event.target.value)} data-testid="account-history-range">
            {RATING_HISTORY_RANGES.map((range) => <option value={range.id} key={range.id}>{range.label}</option>)}
          </select>
        </label>
        {canLoadOlder && <div className="account-history-load">
          {historyState === 'loading' || historyState === 'cancelling'
            ? <><span role="status">{historyState === 'cancelling' ? 'Cancelling older history…' : `Loading older history ${historyProgress?.done || 0}/${historyProgress?.total || '…'} months…`}</span><button className="ghost compact" type="button" disabled={historyState === 'cancelling'} onClick={() => accountSync?.cancelHistory?.(selected.id)}>Cancel</button></>
            : <button className="secondary compact" type="button" disabled={historyWait > 0} title={historyWait > 0 ? `Provider rate limit: retry in ${historyWait}s` : undefined} onClick={() => accountSync?.loadOlderHistory?.(selected.id)}>{historyWait > 0 ? `Retry older history in ${historyWait}s` : 'Load older history'}</button>}
        </div>}
      </div>
    </div>

    {!selected
      ? <div className="account-chart-empty">
        <UserRound size={26} aria-hidden="true" />
        <strong>No account connected</strong>
        <p>Add a Chess.com or Lichess username in Settings → Accounts. The top bar stays at “Connect account” until one is connected.</p>
        <button className="primary compact" type="button" onClick={onOpenSettings}>Connect account</button>
      </div>
      : <>
        <div className="account-live-status">
          <span className={`account-sync ${selected.state}`}><i aria-hidden="true" />{selected.statusLabel}</span>
          <span>{selected.detail}</span>
          {selected.rating !== null && <strong>{selected.rating} {controlLabel}</strong>}
        </div>
        {historyError && <div className="error account-history-error" role="alert">{historyError}</div>}
        {points.length
          ? <>
            <RatingChart points={chartPoints} estimate={estimate} totalPoints={points.length} label={`${selected.label} (${selected.providerLabel}) ${controlLabel}`} />
            <div className="account-chart-foot">
              <span><i className="account-legend-line" aria-hidden="true" />{source} · {selected.label} · {controlLabel} · {rangeLabel}</span>
              {estimate
                ? <span><i className="account-legend-band" aria-hidden="true" />{estimate.label} · ±{Math.round(estimate.margin)} rating</span>
                : <span className="account-chart-hint">Need {Math.max(0, RATING_ESTIMATE_MIN_POINTS - points.length)} more {controlLabel.toLowerCase()} rating point{RATING_ESTIMATE_MIN_POINTS - points.length === 1 ? '' : 's'} for an estimate range.</span>}
            </div>
          </>
          : <div className="account-chart-empty">
            <TrendingUp size={26} aria-hidden="true" />
            <strong>{selected.state === 'syncing' ? 'Loading rating history…' : historyNotice || `No ${controlLabel.toLowerCase()} rating history`}</strong>
            <p>{selected.state === 'syncing' ? `Reading ${selected.providerLabel} for ${selected.label}.` : historyNotice ? `${historyNotice}. The current rating above comes from the provider profile.` : `${selected.label} has no ${controlLabel.toLowerCase()} history points in the cached ${source || 'provider data'}. ${selected.rating !== null ? 'The current rating above comes from the provider profile.' : 'Choose another time control or refresh.'}`}</p>
          </div>}
        {coverage?.known && !coverage.hasOlder && <p className="account-chart-hint">All available {selected.providerLabel} months are cached.</p>}
        <div className="account-stats account-live-stats" aria-label={`${selected.label} synced account totals`}>
          <StatTile label="Current rating" value={selected.rating ?? stats?.current ?? 'No data'} note={`${controlLabel} · ${selected.providerLabel}`} empty={(selected.rating ?? stats?.current) == null} />
          <StatTile label={selected.provider === 'chesscom' ? 'Games in history' : 'Rating points'} value={stats?.points || 0} note={`${source || 'Public provider history'} · ${rangeLabel}`} empty={!stats?.points} />
          <StatTile label="Score" value={stats?.score == null ? 'No result data' : `${stats.score}%`} note={stats?.hasResults ? `${stats.wins} W · ${stats.draws} D · ${stats.losses} L` : 'No game results in this history'} empty={stats?.score == null} />
          <StatTile label="Peak rating" value={stats?.peak ?? 'No data'} note={stats?.change == null ? 'No rating points yet' : `${stats.change >= 0 ? '+' : ''}${stats.change} over ${rangeLabel.toLowerCase()}`} empty={stats?.peak == null} />
        </div>
        <p className="account-live-note">This account and time control only. Ratings from other accounts or providers are never merged or averaged. Last synced {selected.lastSynced}.</p>
      </>}
  </section>;
}

export function PlayerAccountPage({ library = [], accountSync, onOpenSettings, onReview }) {
  const games = useMemo(() => buildPlayerGames(library), [library]);
  const [provider, setProvider] = useState('all');
  const [timeControl, setTimeControl] = useState('all');
  const [range, setRange] = useState('all');
  const stats = useMemo(() => accountSummary(games), [games]);
  const openings = useMemo(() => openingBreakdown(games), [games]);
  const colors = useMemo(() => colorBreakdown(games), [games]);
  const phases = useMemo(() => phaseBreakdown(games), [games]);
  const ratings = useMemo(() => ratingSeries(games, { provider, timeControl, range }), [games, provider, timeControl, range]);
  const estimateAccount = useMemo(
    () => singleTrainingAccountForEstimate(library, accountSync?.settings),
    [library, accountSync?.settings]
  );
  const estimatePoints = useMemo(() => {
    if (!estimateAccount || provider === 'all' || timeControl === 'all' || provider !== estimateAccount.provider) return [];
    return ratings.filter((point) => String(point.username || '').trim().toLowerCase() === estimateAccount.username.toLowerCase());
  }, [ratings, estimateAccount, provider, timeControl]);
  const estimate = useMemo(
    () => estimateAccount && estimatePoints.length === ratings.length ? ratingEstimate(estimatePoints) : null,
    [estimateAccount, estimatePoints.length, ratings.length]
  );
  const providerOptions = [...new Set(games.map((game) => game.provider))];
  const timeOptions = [...new Set(games.map((game) => game.timeControl))];
  const latestRating = stats.latestRating === null ? (games.length ? 'Not available' : 'No games') : Math.round(stats.latestRating);
  const hasRatings = games.some((game) => Number.isFinite(game.rating) && Number.isFinite(game.date));
  const localUsernames = useMemo(() => [...new Set(ratings.map((point) => String(point.username || '').trim()).filter(Boolean))], [ratings]);
  const localAccountLabel = localUsernames.length === 0
    ? 'PGN account'
    : localUsernames.length <= 2
      ? localUsernames.join(' + ')
      : `${localUsernames.slice(0, 2).join(' + ')} + ${localUsernames.length - 2} more`;
  const rows = accountSync?.rows || [];
  const timeControlLabelValue = timeControlLabel(accountSync?.settings?.timeControl || 'rapid');

  return <div className="page account-page">
    <section className="hero"><div><span className="eyebrow">Player account · synced ratings and local game evidence</span><h1>Your games, in one place.</h1><p>Account ratings come from the primary public username you choose; local results and openings come from reviewed games in this browser. The two sources stay separate and clearly labelled.</p></div><UserRound size={40} /></section>

    <section className="panel account-accounts" aria-labelledby="account-connections-title">
      <div className="account-section-head">
        <div><span className="eyebrow">Accounts</span><h2 id="account-connections-title">Connected profiles</h2></div>
        {rows.length > 0 && <button className="ghost compact" type="button" onClick={onOpenSettings}><Settings2 size={15} aria-hidden="true" />Manage accounts</button>}
      </div>
      <p className="account-section-note">Read-only public profiles. The primary account supplies the navigation rating badge for the selected time control ({timeControlLabelValue}); other accounts keep separate ratings and histories.</p>
      {rows.length
        ? <div className="account-list">
          {rows.map((row) => <div className="account-row" key={row.id}>
            <span className={`account-mark ${row.provider}`} aria-hidden="true">{row.providerLabel.slice(0, 1)}</span>
            <div className="account-row-name"><strong>{row.label}{row.tag && <span className={`account-tag-badge ${row.tag}`}>{accountTagLabel(row.tag)}</span>}</strong><span>{row.providerLabel} · @{row.username}</span></div>
            <span className={`account-sync ${row.state}`}><i aria-hidden="true" />{row.statusLabel}{row.primary ? ' · primary' : ''}</span>
            <span className="account-row-meta">{row.rating !== null ? `${row.rating} ${timeControlLabelValue}` : `No ${timeControlLabelValue} rating`} · synced {row.lastSynced}</span>
          </div>)}
        </div>
        : <div className="account-empty-inline"><UserRound size={22} aria-hidden="true" /><strong>No profiles connected</strong><p>Add a Chess.com or Lichess username to sync a public rating. Local reviewed-game stats remain below.</p><button className="primary compact" type="button" onClick={onOpenSettings}>Connect account</button></div>}
    </section>

    {rows.length > 0 && <AccountRatingSection accountSync={accountSync} onOpenSettings={onOpenSettings} />}

    <section className="account-local" aria-labelledby="account-local-title">
      <header className="account-local-head">
        <span className="eyebrow">Local reviewed games · PGN headers</span>
        <h2 id="account-local-title">Local reviewed-game stats</h2>
        <p>These figures come only from reviewed games in this browser. They are separate from the synced account above and are never combined with its rating.</p>
        <TrainingAccountScope accountSync={accountSync} library={library} />
      </header>

      <section className="account-stats" aria-label="Local reviewed-game totals">
        <StatTile label="Local analyzed games" value={stats.games} note={stats.games ? `${stats.resultGames} with a recorded result` : 'No identified-player games yet'} empty={!stats.games} />
        <StatTile label="Latest game rating" value={latestRating} note={stats.latestRatingDate ? `${stats.latestRatingUsername || 'PGN'} · ${stats.latestRatingProvider ? providerLabel(stats.latestRatingProvider) : 'PGN'} ${stats.latestRatingTimeControl ? PLAYER_TIME_CONTROLS.find((item) => item.id === stats.latestRatingTimeControl)?.label || stats.latestRatingTimeControl : ''} · ${formatAccountDate(stats.latestRatingDate)}` : hasRatings ? 'No dated rating found' : 'Import a rated game to show this'} empty={stats.latestRating === null} />
        <StatTile label="Score" value={stats.score === null ? 'No results' : `${stats.score}%`} note={stats.games ? stats.resultGames ? `${stats.counts.win} W · ${stats.counts.draw} D · ${stats.counts.loss} L` : 'Results are missing from the game headers' : 'Review a game with a result'} empty={stats.score === null} />
        <StatTile label="Average accuracy" value={stats.averageAccuracy === null ? 'Not available' : `${stats.averageAccuracy}%`} note={stats.averageAccuracy === null ? 'A game review adds accuracy' : 'Across analyzed games only'} empty={stats.averageAccuracy === null} />
      </section>

      <section className="panel account-rating" aria-labelledby="rating-trend-title">
        <div className="account-section-head account-rating-head">
          <div><span className="eyebrow">Local game ratings · PGN headers</span><h2 id="rating-trend-title">Local game rating trend</h2></div>
          <div className="account-selectors">
            <label>Provider<select value={provider} onChange={(event) => setProvider(event.target.value)}><option value="all">All providers</option>{providerOptions.map((id) => <option key={id} value={id}>{providerLabel(id)}</option>)}</select></label>
            <label>Time control<select value={timeControl} onChange={(event) => setTimeControl(event.target.value)}><option value="all">All time controls</option>{timeOptions.map((id) => <option key={id} value={id}>{PLAYER_TIME_CONTROLS.find((item) => item.id === id)?.label || id}</option>)}</select></label>
            <label>Range<select value={range} onChange={(event) => setRange(event.target.value)}>{PLAYER_RANGES.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
          </div>
        </div>
        {ratings.length
          ? <>
            <RatingChart points={ratings} estimate={estimate} label={`Local game ratings · ${localAccountLabel} · ${providerLabel(provider)} · ${timeControl === 'all' ? 'all time controls' : PLAYER_TIME_CONTROLS.find((item) => item.id === timeControl)?.label || timeControl}`} />
            <div className="account-chart-foot">
              <span><i className="account-legend-line" aria-hidden="true" />Game ratings · PGN headers · {localAccountLabel} · {providerLabel(provider)} · {timeControl === 'all' ? 'all time controls' : PLAYER_TIME_CONTROLS.find((item) => item.id === timeControl)?.label || timeControl}</span>
              {estimate
                ? <span><i className="account-legend-band" aria-hidden="true" />{estimate.label} · ±{Math.round(estimate.margin)} rating</span>
                : <span className="account-chart-hint">{!estimateAccount || provider === 'all' || timeControl === 'all'
                  ? 'Estimate needs one account and one time control.'
                  : estimatePoints.length !== ratings.length
                    ? 'Estimate needs ratings from one account only; filter to that account.'
                    : `Need ${Math.max(0, RATING_ESTIMATE_MIN_POINTS - estimatePoints.length)} more dated rating${RATING_ESTIMATE_MIN_POINTS - estimatePoints.length === 1 ? '' : 's'} for an estimate range.`}</span>}
            </div>
          </>
          : <div className="account-chart-empty">
            <TrendingUp size={26} aria-hidden="true" />
            <strong>{games.length ? 'No rated games in this view' : 'No local game ratings imported'}</strong>
            <p>{games.length ? 'The selected provider, time control or range has no game with both a rating and a date.' : 'Import and review a rated game to build a local rating history from PGN headers.'}</p>
            {!games.length && <button className="primary compact" type="button" onClick={onReview}>Open Game Review</button>}
          </div>}
      </section>

      <div className="account-lower">
        <section className="panel account-openings" aria-labelledby="openings-title">
          <div className="account-section-head"><div><span className="eyebrow">Local repertoire</span><h2 id="openings-title">Openings by win rate</h2></div><span className="account-count">{openings.length} line{openings.length === 1 ? '' : 's'}</span></div>
          {openings.length ? <div className="account-opening-list">{openings.map((opening) => <div className="account-opening-row" key={opening.name}>
            <div className="account-opening-name"><strong>{opening.name}</strong><span>{opening.games} game{opening.games === 1 ? '' : 's'} · {opening.win}W {opening.draw}D {opening.loss}L</span></div>
            <div className="account-bar" role="img" aria-label={`${opening.name}: ${opening.winRate}% win rate`}><i style={{ width: `${opening.winRate}%` }} /></div>
            <strong className="account-opening-rate">{opening.winRate}%</strong>
          </div>)}</div> : <div className="account-empty-inline"><Swords size={22} aria-hidden="true" /><strong>No completed local games yet</strong><p>Openings need a reviewed game result before they can be ranked by win rate.</p></div>}
        </section>

        <section className="panel account-breakdown" aria-labelledby="breakdown-title">
          <div className="account-section-head"><div><span className="eyebrow">Local colour and phase</span><h2 id="breakdown-title">Where the points come from</h2></div><Activity size={20} aria-hidden="true" /></div>
          <div className="account-colours">
            {colors.map((colour) => <div className="account-colour-row" key={colour.color}>
              <div><strong>{colour.label}</strong><span>{colour.games ? `${colour.win}W ${colour.draw}D ${colour.loss}L` : 'No games'}</span></div>
              <div className="account-bar" role="img" aria-label={`${colour.label}: ${colour.score === null ? 'no score' : `${colour.score}% score`}`}><i style={{ width: `${colour.score ?? 0}%` }} /></div>
              <strong>{colour.score === null ? 'Not available' : `${colour.score}%`}</strong>
            </div>)}
          </div>
          <div className="account-phase-head"><h3>Critical moves by phase</h3><p>Share of your moves classified as a mistake, miss or blunder.</p></div>
          <div className="account-phases">
            {phases.map((phase) => <div className="account-phase-row" key={phase.id}>
              <div><strong>{phase.label}</strong><span>{phase.moves ? `${phase.critical} of ${phase.moves} moves` : 'No moves'}</span></div>
              <div className="account-bar phase" role="img" aria-label={`${phase.label}: ${phase.rate === null ? 'no moves' : `${phase.rate}% critical moves`}`}><i style={{ width: `${phase.rate ?? 0}%` }} /></div>
              <strong>{phase.rate === null ? 'No data' : `${phase.rate}%`}</strong>
            </div>)}
          </div>
        </section>
      </div>

      <p className="account-source-note">Local figures are computed from {games.length} identified-player game{games.length === 1 ? '' : 's'} in this browser. <ArrowUpRight size={12} aria-hidden="true" />Account figures above come from the selected public profile.</p>
    </section>
  </div>;
}
