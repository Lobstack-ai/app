/**
 * Fixture answers for the canvas update's design part. Return undefined for a
 * method this part does not answer; the fixture client falls through to its
 * own switch.
 *
 * Two designs in the board pack thread, so the canvas's design tools are on
 * screen in a demo: a two-page story ("Q3 in numbers", with a palette of five
 * and two typefaces), and a link-preview card made as three options. Real
 * files in `public/attachments/<sha256>`, made the way post_design makes them
 * (the toolkit's `.page` sections, Geist embedded), with PNG previews of the
 * options.
 */
import type { Artifact, DesignInfo } from '@harness/core';
import type { CanvasFixtureContext } from './canvas.js';
import { fixtureArtifactDetail } from '../fixtures.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const iso = (ago: number): string => new Date(Date.now() - ago).toISOString();

const base = {
  runId: 'run_board_pack',
  kind: 'file' as const,
  uri: '',
  mediaType: 'text/html',
  metaJson: '{}',
  author: 'bot' as const,
};

const STORY: Artifact = {
  ...base,
  id: 'art_bp_story',
  messageId: 'msg_bp_5',
  title: 'Q3 in numbers',
  name: 'q3-in-numbers.html',
  bytes: 101_321,
  sha256: 'affe0603068863dda9313f9d628d664e39a20c6d97a7f9e581b32eb3bd874eff',
  createdAt: iso(4 * HOUR - 3 * MIN),
  seriesId: 'art_bp_story',
  version: 1,
};

const CARD = { ...base, title: 'Launch card', name: 'launch-card.html', seriesId: 'art_bp_card_1' };
const CARD_BOLD: Artifact = {
  ...CARD,
  id: 'art_bp_card_1',
  messageId: null,
  bytes: 98_536,
  sha256: '7773878f35ec66e3f625cb79306e5b2a5d9b71cbc6b93b2090817fed7a7acd1a',
  createdAt: iso(4 * HOUR - 6 * MIN),
  version: 1,
};
const CARD_QUIET: Artifact = {
  ...CARD,
  id: 'art_bp_card_2',
  messageId: null,
  bytes: 98_437,
  sha256: '448b97d2d0470cbcf70d14b91836185c0b38df9e5004ab9a9ef3720daca164ef',
  createdAt: iso(4 * HOUR - 6 * MIN),
  version: 2,
};
const CARD_PHOTO: Artifact = {
  ...CARD,
  id: 'art_bp_card_3',
  messageId: 'msg_bp_5',
  bytes: 98_822,
  sha256: '5ce74fe630f916a66904eeb4ce92371058040ae99496d89743e1e7bed68ab791',
  createdAt: iso(4 * HOUR - 6 * MIN),
  version: 3,
};

/** The designs, for the fixture client's thread and library. */
export const DESIGN_FIXTURE_ARTIFACTS: Artifact[] = [STORY, CARD_BOLD, CARD_QUIET, CARD_PHOTO];

/** Versions made in this window by Restore This Version and Use This. */
export const DESIGN_EDITS: Artifact[] = [];

const FONTS = ['Geist', 'JetBrains Mono'];
const palette = (bg: string, ink: string, muted: string, accent: string, line: string): DesignInfo['palette'] => [
  { name: '--bg', value: bg },
  { name: '--ink', value: ink },
  { name: '--muted', value: muted },
  { name: '--accent', value: accent },
  { name: '--line', value: line },
];

const OPTIONS: DesignInfo['options'] = [
  { artifactId: CARD_BOLD.id, label: 'Bold', version: 1, sha256: CARD_BOLD.sha256, previewSha256: 'ff2fd5069936376fb3027dbbc990cf0446b91212991a814105eb05da4480e47e' },
  { artifactId: CARD_QUIET.id, label: 'Quiet', version: 2, sha256: CARD_QUIET.sha256, previewSha256: 'c1d9e0c3ebfca5b9a251c718e8e1b5560205db77d99fda20bda84a11cadf30c3' },
  { artifactId: CARD_PHOTO.id, label: 'Photo-led', version: 3, sha256: CARD_PHOTO.sha256, previewSha256: '45f95953fe49d59fa13d4f765ee4ee9e390d68a863728a5591219abfcfc1d5d9' },
];

const card = (p: DesignInfo['palette'], paletteName: string): DesignInfo => ({
  width: 1200,
  height: 630,
  preset: 'og',
  pages: 1,
  palette: p,
  paletteName,
  fonts: FONTS,
  options: OPTIONS,
});

/** A design's info by its bytes, so a restored copy reads as what it was restored from. */
const INFO = new Map<string, DesignInfo>([
  [
    STORY.sha256,
    {
      width: 1080,
      height: 1920,
      preset: 'story',
      pages: 2,
      palette: palette('#0b0b0c', '#f5f5f2', '#9a9a94', '#d6ff3d', '#26262a'),
      paletteName: null,
      fonts: FONTS,
      options: [],
    },
  ],
  [CARD_BOLD.sha256, card(palette('#0c0c0d', '#f5f5f2', '#9a9a94', '#d6ff3d', '#26262a'), 'ink')],
  [CARD_QUIET.sha256, card(palette('#faf9f6', '#111111', '#6b6a65', '#ff4f1f', '#e4e1da'), 'paper')],
  [CARD_PHOTO.sha256, card(palette('#08172b', '#eaf2ff', '#8fa6c4', '#4fe3c1', '#1d3557'), 'ocean')],
]);

export function canvasDesignFixture(method: string, params: Record<string, unknown>, ctx: CanvasFixtureContext): unknown {
  switch (method) {
    case 'artifact.design': {
      const { artifact } = fixtureArtifactDetail(String(params['artifactId']));
      return INFO.get(artifact.sha256) ?? null;
    }
    case 'artifact.restore': {
      const d = fixtureArtifactDetail(String(params['artifactId']));
      const series = d.artifact.seriesId ?? d.artifact.id;
      const top = Math.max(...d.versions.map((v) => v.version ?? 1));
      const next: Artifact = {
        ...d.artifact,
        id: `art_restored_${Date.now()}`,
        messageId: null,
        createdAt: new Date().toISOString(),
        seriesId: series,
        version: top + 1,
        author: 'person',
      };
      DESIGN_EDITS.push(next);
      ctx.emit('artifact.created', { artifact: next });
      return next;
    }
    default:
      return undefined;
  }
}
