# MAM4U — Music Animation Machine For You

Plays a MIDI (.mid) or MAMPlayer (.mamx) file as a Music Animation Machine display and
exports it as an MP4 video with sound. Runs entirely in the browser; no server-side code.

Try it at https://www.musanim.com/MAM4U/ (introduction) and https://www.musanim.com/MAM4U/app/
(the player).

## Making your own version

MAM4U is a demonstration of an idea: animated graphical scores you make yourself. I'm not adding
features to it, but you're welcome to. Fork or download this repository and change it however
you like; an AI coding assistant such as Claude Code can do it from a description of what you
want. The layout below is a starting point for finding your way around.

Questions, and versions you've made: use this repository's
[Discussions](https://github.com/musanim/MAM4U/discussions), where users help each other. I
read it now and then but can't promise to answer.

## Running it locally

Browsers won't load the SoundFont or the background audio renderer from a `file://` page, so
serve the folder, for example:

    python3 -m http.server 8000

then open http://localhost:8000 (the introduction page) or http://localhost:8000/app/ (the
player) in Chrome, Edge, Safari or Firefox. Video export needs WebCodecs (current versions of
all four).

To put it on your own site, upload these files as they are. The hidden `.htaccess` (Apache)
makes browsers pick up new versions of the scripts at once instead of running cached old ones.

## License

MIT (see `LICENSE`). The bundled libraries and SoundFont keep their own licenses, listed there.

## Layout

- `index.html` — the introduction page (what the player is, how to use it, files to try);
  styled like musanim.com's own pages
- `files/` — the MIDI and audio files offered for download on that page
- `app/` — the player itself; everything below is inside it
- `index.html`, `style.css` — the player's page
- `js/app.js` — UI, playback clock, export wiring
- `js/mamdata.js` — .mid / .mamx loader (port of MamData/PartManager)
- `js/colors.js` — color scheme (port of ColorManager/AdobeColors)
- `js/renderers/` — one file per display; each is a pure function of song time
- `js/audio-worker.js` — renders the song's audio with a SoundFont, in a background thread
- `js/export.js` — offline frame rendering + WebCodecs encoding + MP4 muxing
- `vendor/` — spessasynth_core 4.3.22 (Apache-2.0, bundled with esbuild) and mp4-muxer 5.2.2 (MIT)
- `soundfonts/` — GeneralUser GS 2.0.3 (free to redistribute; see its license file), and
  `GeneralUser-GS-Piano.sf3`, its Grand Piano alone
