import { GuessTheGmMove } from '../components/GuessTheGmMove.jsx';
import { ThinkingProcessDrill } from '../components/ThinkingProcessDrill.jsx';
import { EvalDrill } from '../components/EvalDrill.jsx';
import { BlindfoldDrill } from '../components/BlindfoldDrill.jsx';
import { IntuitionStorm } from '../components/IntuitionStorm.jsx';
import { ManeuversFlow } from '../components/ManeuversFlow.jsx';
import { OpeningModelsExplorer } from '../components/OpeningModelsExplorer.jsx';
import { BlunderFixHub } from '../components/BlunderFixHub.jsx';
import { TimeManagementReport } from '../components/TimeManagementReport.jsx';
import { OpeningWeaknessFinder } from '../components/OpeningWeaknessFinder.jsx';
import { EndgameHub } from '../components/EndgameHub.jsx';
import './command-modules.css';

export function GrandmasterTelemetryPage({ onNavigate }) {
  return (
    <section className="page gm-telemetry-page" data-testid="module-page-telemetry">
      <header className="gm-page-head">
        <div>
          <span className="eyebrow">Grandmaster Telemetry · Guess The Move</span>
          <h1>Think like a Grandmaster, move by move.</h1>
        </div>
      </header>
      <GuessTheGmMove onNavigate={onNavigate} />
    </section>
  );
}

export function ProphylaxisEnginePage({ onNavigate }) {
  return <ThinkingProcessDrill onNavigate={onNavigate} />;
}

export function TacticalAuditPage({ library = [], onNavigate }) {
  return <BlunderFixHub library={library} onNavigate={onNavigate} />;
}

export function PacingAnalyticsPage({ library = [], games = [] }) {
  return <TimeManagementReport library={library} games={games} />;
}

export function VisualizationGridPage() {
  return <BlindfoldDrill />;
}

export function PositionMatrixPage({ games = [], onNavigate }) {
  return <OpeningModelsExplorer games={games} onNavigate={onNavigate} />;
}

export function EvalDrillPage({ onNavigate }) {
  return <EvalDrill onNavigate={onNavigate} />;
}

export function IntuitionStormPage() {
  return <IntuitionStorm />;
}

export function ManeuversFlowPage() {
  return <ManeuversFlow />;
}

export function OpeningWeaknessPage({ library = [], games = [], onNavigate }) {
  return (
    <section className="page occ-drill-page" data-testid="module-page-opening-weakness">
      <header className="occ-drill-header">
        <div>
          <span className="eyebrow">Database · Opening Weakness Finder</span>
          <h1>Find Opening Weaknesses</h1>
          <p className="occ-drill-sub">
            Scan any Lichess username, Chess.com username, or OTB player name to expose underperforming openings by color.
          </p>
        </div>
      </header>
      <OpeningWeaknessFinder library={library} games={games} onNavigate={onNavigate} />
    </section>
  );
}

export function EndgameHubPage(props) {
  return <EndgameHub {...props} />;
}
