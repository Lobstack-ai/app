/**
 * Who follows people from site to site, and who sells what they saw. The
 * person's browser asks these for nothing (webBrowser.ts), and New Tab counts
 * what was stopped. Only hosts that do nothing else are here: a site's own
 * parts, and log-ins with another account, keep working.
 */
const HOSTS = [
  '2mdn.net', 'adform.net', 'adnxs.com', 'adroll.com', 'adsafeprotected.com', 'adsrvr.org', 'agkn.com', 'amazon-adsystem.com', 'amplitude.com', 'app-measurement.com',
  'bat.bing.com', 'bidswitch.net', 'bluekai.com', 'bounceexchange.com', 'casalemedia.com', 'chartbeat.com', 'chartbeat.net', 'clarity.ms', 'connect.facebook.net/*/fbevents.js', 'contextweb.com',
  'crazyegg.com', 'criteo.com', 'criteo.net', 'crwdcntrl.net', 'demdex.net', 'doubleclick.net', 'doubleverify.com', 'everesttech.net', 'exelator.com', 'eyeota.net',
  'fullstory.com', 'google-analytics.com', 'googleadservices.com', 'googlesyndication.com', 'googletagservices.com', 'heapanalytics.com', 'hotjar.com', 'hotjar.io', 'id5-sync.com', 'imrworldwide.com',
  'indexww.com', 'krxd.net', 'liadm.com', 'mathtag.com', 'media.net', 'mixpanel.com', 'moatads.com', 'mouseflow.com', 'mxpnl.com', 'nr-data.net',
  'omtrdc.net', 'openx.net', 'outbrain.com', 'parsely.com', 'pippio.com', 'pubmatic.com', 'px.ads.linkedin.com', 'quantcount.com', 'quantserve.com', 'rlcdn.com',
  'rubiconproject.com', 'scorecardresearch.com', 'segment.io', 'serving-sys.com', 'sharethrough.com', 'simpli.fi', 'smartadserver.com', 'static.ads-twitter.com', 'taboola.com', 'tapad.com',
  'teads.tv', 'tiktok.com/i18n/pixel', 'tremorhub.com', 'triplelift.com', 'turn.com', 'yieldmo.com', 'zemanta.com', 'zergnet.com',
];

export const TRACKERS: string[] = HOSTS.flatMap((h) => (h.includes('/') ? [`*://${h}*`, `*://*.${h}*`] : [`*://${h}/*`, `*://*.${h}/*`]));
