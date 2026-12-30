import { useState } from 'react';
import { p } from '../../p.js';
import { Btn } from '../../parts.js';
import { ROBOTICS, type Listing } from './listings.js';
import { Sec, type Act, Card, Chips } from './parts.js';

/** What each package is for, as somebody building a robot thinks of it. */
const JOBS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['Moving', ['pin', 'ompl', 'ruckig', 'mink', 'py-trees', 'xarm-python-sdk', 'ur-rtde', 'lerobot', 'rapier3d']],
  ['Seeing', ['opencv-python', 'supervision', 'open3d', 'kiss-icp', 'pyrealsense2', 'depthai', 'gocv']],
  ['Simulating', ['mujoco', 'gymnasium', 'genesis-world', 'robot-descriptions', '@mujoco/mujoco', 'urdf-loader']],
  ['Boards and Motors', ['pyserial', 'serialport', 'python-can', 'dynamixel-sdk', 'odrive', 'mpremote', 'Jetson.GPIO', 'rustypot', 'esp-hal', 'can', 'gobot']],
  ['ROS and Recordings', ['roslibpy', 'roslib', 'r2r', 'rclnodejs', 'rosbags', 'mcap', '@mcap/core', 'rerun-sdk']],
  ['Drones and Fleets', ['mavsdk', 'mavlink', 'gomavlib', 'vda-5050-lib']],
];

/** For people who build and run robots: what is on every shelf for them, in one place. */
export function Robotics({ all, act, onOpen, onModels }: { all: readonly Listing[]; act: (l: Listing) => Act; onOpen: (id: string) => void; onModels: () => void }): JSX.Element {
  const [job, setJob] = useState('All');
  const mine = all.filter((l) => l.robots);
  const of = (s: Listing['shelf']): Listing[] => mine.filter((l) => l.shelf === s);
  const names = JOBS.find(([j]) => j === job)?.[1];
  const packs = of('lob').filter((l) => l.pack && (!names || names.includes(l.name)));
  const senses = all.filter((l) => l.model?.sees && (l.model.hears || l.model.small)).sort((a, b) => Number(!!b.model!.hears) - Number(!!a.model!.hears));
  const grid = (list: readonly Listing[], photo = list.every((l) => l.photo)): JSX.Element => (
    <div className={p('st-grid')}>
      {list.map((l) => (
        <Card key={l.id} l={l} act={act(l)} onOpen={() => onOpen(l.id)} photo={photo} />
      ))}
    </div>
  );
  return (
    <>
      <div className="os-banner os-robots" style={{ backgroundImage: 'url("/store/robotics.webp")' }}>
        <div>
          <div className={p('st-hero-h')}>{ROBOTICS.name}</div>
          <p>{ROBOTICS.line}</p>
          <Btn kind="white" onClick={() => onOpen('astac:robot-cell')}>
            See Robot Cell
          </Btn>
        </div>
      </div>
      <Sec title="Agents and Playbooks">{grid([...of('agents'), ...of('skills')])}</Sec>
      <Sec title="Parts to Build With">{grid(of('lob').filter((l) => l.program))}</Sec>
      <Sec title="Code for Your Robot">
        <Chips all={['All', ...JOBS.map(([j]) => j)]} on={job} onPick={setJob} />
        {grid(packs)}
      </Sec>
      <Sec
        title="Models That See and Hear, on This Computer"
        end={
          <button type="button" className={p('link')} onClick={onModels}>
            Cloud Ones
          </button>
        }
      >
        {grid(senses)}
      </Sec>
      <Sec title="For Your Desktop">{grid(of('looks'))}</Sec>
      <small className={p('muted wn-n')}>An agent is not a safety system. Emergency stops, fences and speed limits stay in charge of every robot, whatever is installed here</small>
    </>
  );
}
