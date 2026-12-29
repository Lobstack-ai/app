import { p } from '../../p.js';
import { Btn } from '../../parts.js';
import { ROBOTICS, type Listing } from './listings.js';
import { Sec, type Act, Card } from './parts.js';
import { ArtGrid } from './Premium.js';

/** For people who build and run robots: what is on every shelf for them, in one place. */
export function Robotics({ all, act, onOpen, onModels }: { all: readonly Listing[]; act: (l: Listing) => Act; onOpen: (id: string) => void; onModels: () => void }): JSX.Element {
  const mine = all.filter((l) => l.robots);
  const of = (s: Listing['shelf']): Listing[] => mine.filter((l) => l.shelf === s);
  const grid = (list: readonly Listing[]): JSX.Element => (
    <div className={p('st-grid')}>
      {list.map((l) => (
        <Card key={l.id} l={l} act={act(l)} onOpen={() => onOpen(l.id)} />
      ))}
    </div>
  );
  return (
    <>
      <div className="os-banner" style={{ backgroundImage: 'url("/store/robotics.webp")' }}>
        <div>
          <div className={p('st-hero-h')}>{ROBOTICS.name}</div>
          <p>{ROBOTICS.line}</p>
          <Btn kind="white" onClick={() => onOpen('premium:robot-cell')}>
            See Robot Cell
          </Btn>
        </div>
      </div>
      <Sec title="Premium">
        <ArtGrid list={[...of('premium'), ...all.filter((l) => l.id === 'premium:engineer' || l.id === 'premium:watchtower' || l.id === 'premium:release-captain')]} act={act} onOpen={onOpen} />
      </Sec>
      <Sec title="Agents and Playbooks">{grid([...of('agents'), ...of('skills')])}</Sec>
      <Sec title="Code for Your Robot">{grid(of('lob'))}</Sec>
      <Sec
        title="Models That See"
        end={
          <button type="button" className={p('link')} onClick={onModels}>
            Browse
          </button>
        }
      >
        <p className={p('muted')}>Models that read pictures and use apps, for sorting, counting and checking what a camera saw</p>
      </Sec>
      <Sec title="For Your Desktop">{grid(of('looks'))}</Sec>
      <small className={p('muted wn-n')}>An agent is not a safety system. Emergency stops, fences and speed limits stay in charge of every robot, whatever is installed here</small>
    </>
  );
}
