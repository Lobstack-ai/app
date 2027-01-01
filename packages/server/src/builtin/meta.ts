import { ToolError, str, type BuiltinTool, type HttpOptions } from './tool.js';
import { Refused, idArg, limitArg, list, obj, rest, show, text, trim, type Rest } from './rest.js';

/*
 * FACEBOOK PAGES AND INSTAGRAM, through Meta's own API.
 *
 * Meta's own servers for AI apps turn away every app it hasn't picked, so these
 * ask its Graph API with the person's log-in. Reading runs by itself. A post or
 * a reply is seen by other people the moment it is made, so each one asks.
 */
const VERSION = 'v27.0';
const ID = /^\d{1,30}(_\d{1,30})?$/;

const meta = (name: string, token: string, http: HttpOptions): Rest =>
  rest({
    name,
    token,
    http,
    said: (body) => {
      const e = obj(obj(body).error);
      return { text: text(e.error_user_msg) || text(e.message), ...(e.code !== undefined ? { code: e.code as number } : {}) };
    },
    trace: 'x-fb-trace-id',
    // Meta says a log-in has ended with a 400.
    ended: (code) => code === 190,
  });

const post = (fields: Record<string, string>): { method: string; headers: Record<string, string>; body: string } => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(fields),
});

/**
 * Numbers about a post, a Page or an account. Meta retires these names a few at
 * a time and refuses the whole question over one it no longer knows, so a
 * refusal asks for each by itself and keeps those that answer.
 */
async function results(ask: (metrics: string) => Promise<unknown>, metrics: readonly string[]): Promise<Record<string, unknown>> {
  const read = (body: unknown): [string, unknown][] =>
    list(obj(body).data).map((d) => {
      const values = list(d.values);
      const v = d.total_value !== undefined ? obj(d.total_value).value : values.length > 1 ? values.map((x) => trim({ day: text(x.end_time).slice(0, 10), value: x.value })) : values[0]?.value;
      return [text(d.name), v];
    });
  const unknown = (err: unknown): boolean => err instanceof Refused && err.refusal.status === 400 && err.refusal.code === 100;
  try {
    return Object.fromEntries(read(await ask(metrics.join(','))));
  } catch (err) {
    if (!unknown(err)) throw err;
    const out: [string, unknown][] = [];
    for (const m of metrics) {
      try {
        out.push(...read(await ask(m)));
      } catch (one) {
        if (!unknown(one)) throw one;
      }
    }
    if (out.length === 0) throw err;
    return Object.fromEntries(out);
  }
}
const some = (r: Record<string, unknown>): string => (Object.keys(trim(r)).length === 0 ? 'Meta has no numbers for this yet.' : show(r));

function httpsArg(v: unknown, name: string): string {
  const s = str(v);
  try {
    if (new URL(s).protocol === 'https:') return s;
  } catch {
    /* said below */
  }
  throw new ToolError(`${name} must be a whole https address.`);
}

/* ------------------------------------------------------------------ */
/* Facebook Pages                                                      */
/* ------------------------------------------------------------------ */

export function facebookPagesTools({ token, http }: { token: string; http: HttpOptions }): BuiltinTool[] {
  const me = meta('Facebook', token, http);
  const at = (path: string, q: Record<string, string> = {}): string => `https://graph.facebook.com/${VERSION}/${path}${Object.keys(q).length ? `?${new URLSearchParams(q)}` : ''}`;
  let pages: Record<string, unknown>[] | null = null;
  const mine = async (): Promise<Record<string, unknown>[]> => (pages ??= list(obj(await me.ask(at('me/accounts', { fields: 'id,name,category,link,followers_count,access_token', limit: '100' }))).data));
  /** A Page is acted for with its own key, which Facebook hands to whoever runs it. It stays in here. */
  const page = async (id: string): Promise<Rest> => {
    const p = (await mine()).find((x) => x.id === id);
    const key = text(p?.access_token);
    if (!key) throw new ToolError('You don’t run a Page with that id, or Facebook wasn’t told Lobstack may use it. See facebook_pages.');
    return meta('Facebook', key, http);
  };
  const pageId = { type: 'string', description: 'From facebook_pages.' };
  const limit = { type: 'integer', description: 'How many at most, up to 100. 25 if left out.' };
  /** A post's id starts with its Page's. */
  const postArg = (v: unknown): { id: string; page: string } => {
    const id = idArg(v, 'post_id', /^\d{1,30}_\d{1,30}$/);
    return { id, page: id.split('_')[0]! };
  };
  return [
    {
      name: 'facebook_pages',
      description: 'The Facebook Pages the person runs and let Lobstack use, with their ids.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      readOnly: true,
      async run() {
        const all = await mine();
        return all.length === 0
          ? 'No Pages. Either the person runs none, or none was ticked when they logged in.'
          : show(all.map((p) => trim({ page_id: text(p.id), name: text(p.name), category: text(p.category), followers: p.followers_count, link: text(p.link) })));
      },
    },
    {
      name: 'facebook_posts',
      description: 'A Page’s latest posts, with reactions, comments and shares.',
      inputSchema: { type: 'object', properties: { page_id: pageId, limit }, required: ['page_id'], additionalProperties: false },
      readOnly: true,
      async run(a) {
        const id = idArg(a.page_id, 'page_id', ID);
        const r = await (await page(id)).ask(at(`${id}/posts`, { fields: 'id,message,created_time,permalink_url,shares,reactions.limit(0).summary(total_count),comments.limit(0).summary(total_count)', limit: String(limitArg(a.limit)) }));
        const posts = list(obj(r).data);
        const count = (v: unknown): unknown => obj(obj(v).summary).total_count;
        return posts.length === 0 ? 'No posts yet.' : show(posts.map((p) => trim({ post_id: text(p.id), posted: text(p.created_time), text: text(p.message), reactions: count(p.reactions), comments: count(p.comments), shares: obj(p.shares).count, link: text(p.permalink_url) })));
      },
    },
    {
      name: 'facebook_comments',
      description: 'The comments on one of a Page’s posts, newest first.',
      inputSchema: { type: 'object', properties: { post_id: { type: 'string', description: 'From facebook_posts.' }, limit }, required: ['post_id'], additionalProperties: false },
      readOnly: true,
      async run(a) {
        const p = postArg(a.post_id);
        const r = await (await page(p.page)).ask(at(`${p.id}/comments`, { fields: 'id,from,message,created_time,like_count,comment_count', order: 'reverse_chronological', limit: String(limitArg(a.limit)) }));
        const all = list(obj(r).data);
        return all.length === 0 ? 'No comments.' : show(all.map((c) => trim({ comment_id: text(c.id), from: text(obj(c.from).name), said: text(c.message), when: text(c.created_time), likes: c.like_count, replies: c.comment_count })));
      },
    },
    {
      name: 'facebook_page_results',
      description: 'How a Page did over the last day, week or 28 days: views, people reached and engagement. Facebook keeps these for Pages with 100 likes or more.',
      inputSchema: { type: 'object', properties: { page_id: pageId, period: { type: 'string', enum: ['day', 'week', 'days_28'], description: 'Week if left out.' } }, required: ['page_id'], additionalProperties: false },
      readOnly: true,
      async run(a) {
        const id = idArg(a.page_id, 'page_id', ID);
        const period = str(a.period) || 'week';
        if (!['day', 'week', 'days_28'].includes(period)) throw new ToolError('period must be day, week or days_28.');
        const p = await page(id);
        return some(await results((metric) => p.ask(at(`${id}/insights`, { metric, period })), ['page_media_view', 'page_total_media_view_unique', 'page_views_total', 'page_post_engagements', 'page_daily_follows_unique']));
      },
    },
    {
      name: 'facebook_publish_post',
      description: 'Publish a post on a Page, as the Page. Everybody can see it at once.',
      inputSchema: { type: 'object', properties: { page_id: pageId, text: { type: 'string', description: 'The post.' }, link: { type: 'string', description: 'A web address to show under it.' }, image_url: { type: 'string', description: 'A picture on the web to post with it. Not with a link.' } }, required: ['page_id', 'text'], additionalProperties: false },
      readOnly: false,
      async run(a) {
        const id = idArg(a.page_id, 'page_id', ID);
        const message = str(a.text);
        if (!message) throw new ToolError('Say what to post.');
        if (str(a.link) && str(a.image_url)) throw new ToolError('A post takes a link or a picture, not both.');
        const p = await page(id);
        const r = str(a.image_url)
          ? await p.ask(at(`${id}/photos`), post({ caption: message, url: httpsArg(a.image_url, 'image_url') }))
          : await p.ask(at(`${id}/feed`), post({ message, ...(str(a.link) ? { link: httpsArg(a.link, 'link') } : {}) }));
        return show({ posted: true, post_id: text(obj(r).post_id) || text(obj(r).id) });
      },
    },
    {
      name: 'facebook_reply_to_comment',
      description: 'Reply to a comment on a Page’s post, as the Page. Everybody can see it at once.',
      inputSchema: { type: 'object', properties: { page_id: pageId, comment_id: { type: 'string', description: 'From facebook_comments.' }, text: { type: 'string', description: 'The reply.' } }, required: ['page_id', 'comment_id', 'text'], additionalProperties: false },
      readOnly: false,
      async run(a) {
        const id = idArg(a.comment_id, 'comment_id', ID);
        const message = str(a.text);
        if (!message) throw new ToolError('Say what to reply.');
        const r = await (await page(idArg(a.page_id, 'page_id', ID))).ask(at(`${id}/comments`), post({ message }));
        return show({ replied: true, comment_id: text(obj(r).id) });
      },
    },
  ];
}

/* ------------------------------------------------------------------ */
/* Instagram                                                           */
/* ------------------------------------------------------------------ */

const CAPTION_MAX = 2200;

export function instagramTools({ token, http, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }: { token: string; http: HttpOptions; wait?: (ms: number) => Promise<void> }): BuiltinTool[] {
  const api = meta('Instagram', token, http);
  const at = (path: string, q: Record<string, string> = {}): string => `https://graph.instagram.com/${VERSION}/${path}${Object.keys(q).length ? `?${new URLSearchParams(q)}` : ''}`;
  const mediaId = { type: 'string', description: 'From instagram_posts.' };
  const limit = { type: 'integer', description: 'How many at most, up to 100. 25 if left out.' };
  return [
    {
      name: 'instagram_account',
      description: 'The connected Instagram account: its name, followers and how many posts it has.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      readOnly: true,
      async run() {
        const m = obj(await api.ask(at('me', { fields: 'username,name,account_type,followers_count,follows_count,media_count' })));
        return show(trim({ username: text(m.username), name: text(m.name), kind: text(m.account_type), followers: m.followers_count, following: m.follows_count, posts: m.media_count }));
      },
    },
    {
      name: 'instagram_posts',
      description: 'The account’s latest Instagram posts, with likes and comments.',
      inputSchema: { type: 'object', properties: { limit }, additionalProperties: false },
      readOnly: true,
      async run(a) {
        const all = list(obj(await api.ask(at('me/media', { fields: 'id,caption,media_type,permalink,timestamp,like_count,comments_count', limit: String(limitArg(a.limit)) }))).data);
        return all.length === 0 ? 'No posts yet.' : show(all.map((m) => trim({ media_id: text(m.id), posted: text(m.timestamp), kind: text(m.media_type), caption: text(m.caption), likes: m.like_count, comments: m.comments_count, link: text(m.permalink) })));
      },
    },
    {
      name: 'instagram_post_results',
      description: 'How one Instagram post did: views, reach, likes, comments, saves and shares.',
      inputSchema: { type: 'object', properties: { media_id: mediaId }, required: ['media_id'], additionalProperties: false },
      readOnly: true,
      async run(a) {
        const id = idArg(a.media_id, 'media_id', ID);
        return some(await results((metric) => api.ask(at(`${id}/insights`, { metric })), ['views', 'reach', 'likes', 'comments', 'saved', 'shares', 'total_interactions']));
      },
    },
    {
      name: 'instagram_account_results',
      description: 'How the Instagram account did over the last days: views, reach, visits to the profile and interactions.',
      inputSchema: { type: 'object', properties: { days: { type: 'integer', description: 'How many days back, up to 30. 7 if left out.' } }, additionalProperties: false },
      readOnly: true,
      async run(a) {
        const until = Math.floor(Date.now() / 1000);
        const since = until - limitArg(a.days, 7, 30) * 86_400;
        return some(await results((metric) => api.ask(at('me/insights', { metric, period: 'day', metric_type: 'total_value', since: String(since), until: String(until) })), ['views', 'reach', 'profile_views', 'accounts_engaged', 'total_interactions']));
      },
    },
    {
      name: 'instagram_comments',
      description: 'The comments on one Instagram post.',
      inputSchema: { type: 'object', properties: { media_id: mediaId, limit }, required: ['media_id'], additionalProperties: false },
      readOnly: true,
      async run(a) {
        const id = idArg(a.media_id, 'media_id', ID);
        const all = list(obj(await api.ask(at(`${id}/comments`, { fields: 'id,username,text,timestamp,like_count', limit: String(limitArg(a.limit)) }))).data);
        return all.length === 0 ? 'No comments.' : show(all.map((c) => trim({ comment_id: text(c.id), from: text(c.username), said: text(c.text), when: text(c.timestamp), likes: c.like_count })));
      },
    },
    {
      name: 'instagram_reply_to_comment',
      description: 'Reply to a comment on Instagram, as the account. Everybody can see it at once.',
      inputSchema: { type: 'object', properties: { comment_id: { type: 'string', description: 'From instagram_comments.' }, text: { type: 'string', description: 'The reply.' } }, required: ['comment_id', 'text'], additionalProperties: false },
      readOnly: false,
      async run(a) {
        const id = idArg(a.comment_id, 'comment_id', ID);
        const message = str(a.text);
        if (!message) throw new ToolError('Say what to reply.');
        const r = await api.ask(at(`${id}/replies`), post({ message }));
        return show({ replied: true, comment_id: text(obj(r).id) });
      },
    },
    {
      name: 'instagram_publish',
      description: 'Publish a picture or a reel on Instagram, as the account. Everybody can see it at once. The file must already be on the web: Instagram fetches it from there. Pictures must be JPEG.',
      inputSchema: { type: 'object', properties: { image_url: { type: 'string', description: 'The picture’s web address. One of this or video_url.' }, video_url: { type: 'string', description: 'The reel’s web address.' }, caption: { type: 'string', description: `Up to ${CAPTION_MAX} characters.` } }, additionalProperties: false },
      readOnly: false,
      async run(a) {
        const image = str(a.image_url);
        const video = str(a.video_url);
        if (Boolean(image) === Boolean(video)) throw new ToolError('Give a picture or a video: one of image_url and video_url.');
        const caption = str(a.caption);
        if (caption.length > CAPTION_MAX) throw new ToolError(`That caption is ${caption.length} characters. Instagram takes ${CAPTION_MAX}.`);
        const made = obj(await api.ask(at('me/media'), post({ ...(image ? { image_url: httpsArg(image, 'image_url') } : { media_type: 'REELS', video_url: httpsArg(video, 'video_url') }), ...(caption ? { caption } : {}) })));
        const container = idArg(made.id, 'Instagram’s answer', ID);
        // Instagram fetches the file first: a moment for a picture, a few minutes for a reel.
        for (let i = 0; ; i++) {
          const status = text(obj(await api.ask(at(container, { fields: 'status_code' }))).status_code);
          if (status === 'FINISHED') break;
          if (status === 'ERROR' || status === 'EXPIRED') throw new ToolError('Instagram couldn’t use that file, so nothing was posted. Check that the address opens by itself, and that a picture is a JPEG.');
          if (i >= 24) throw new ToolError('Instagram is still getting that file ready, so nothing was posted. Try again in a few minutes.');
          await wait(i < 4 ? 2000 : 5000);
        }
        const done = obj(await api.ask(at('me/media_publish'), post({ creation_id: container })));
        return show({ posted: true, media_id: text(done.id) });
      },
    },
  ];
}
