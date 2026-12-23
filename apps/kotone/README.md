# Kotone 三景

A Japanese song on one of three little stages that live on your desktop. Spotify plays it; the words come with furigana, a Chinese
translation and the grammar of every line; [Codex](https://github.com/openai/codex), on your own plan, writes the annotations.

It is [Kotone](https://github.com/typedgrammar/kotone) by Yifeng Wang in another shape: the same library, annotation format,
checker and lyric sources (`vendor/kotone`, MIT), with a three.js interface on the ThreeRT desktop host, in the way of the old
skinned players. There is no window, only the stage; everywhere around it, clicks go through to the desktop. The interface is
in Chinese, for whom Kotone is made.

![彗星, 夜行 and 群青: an ice comet in a watercolour porthole; a paper girl running along a rooftop fence under a big moon; an ultramarine oil painting on an easel](../../docs/kotone.jpg)

## Three stages

| | | How far the song is | The sound |
|---|---|---|---|
| **彗星** comet | a watercolour porthole on the sea at night, a comet of cut ice over it. The sky goes from dusk to night to dawn in the course of the song | a small comet round the rim, a star where each line begins | rings on the water |
| **夜行** night run | a card of cut paper: a girl runs along a roof, the words are set in columns as in a book. When you pause she slows down, stands, and looks up | a train on its rail, a sleeper for each line | the lit windows of the town |
| **群青** ultramarine | an easel. The cover of the song is painted over again in one blue, stroke by stroke, and is finished when the song is | the brush on the ledge | paint running from the lyric |

By default the song chooses: its title for the songs these were made for (YOASOBI's 優しい彗星, 夜に駆ける and 群青), the colours of its
cover for all others.

**桌面歌词**, desktop lyrics (D), is the line alone, over everything else.

![The pane with a line taken apart, the scrolling lyrics, and the desktop lyrics](../../docs/kotone-pane.jpg)

## Working it

| | |
|---|---|
| drag the stage | moves it |
| double-click it, L | opens and closes the pane: 歌词 lyrics, 曲目 songs, 解析 one line taken apart, 标注 the annotation desk (Tab goes round) |
| hover | play, previous, next; the progress line can be dragged |
| Space, ← →, ⌘← ⌘→ | play or pause; a line back or on; the song before or after |
| click a line; double-click it | plays from it; takes it apart |
| F | keeps the line, among Kotone's favourites |
| 1 2 3, 0 | a stage; back to the song's own |
| T, right button | stay on top; the menu |

A song that is playing in Spotify but not in the library can be added with one button: it finds the lyrics (NetEase, QQ Music,
Kugou, LRCLIB; only the Japanese, never a platform's translation) and the cover. 标注 then has Codex annotate it, up to eight
sessions in parallel, and a line appears as soon as it passes Kotone's checker. Searching for songs that are not playing, the
vocabulary and the grammar outline are Kotone's own; the two apps can be open at once.

## What it operates, and what it may

It is the first app on [`ThreeRT.connect`](https://github.com/meshy-dev/ThreeRT/blob/main/docs/CONNECT.md), the runtime's
connectors, and is meant to be read as an example of them. Everything outside itself is declared in [`app.json`](app.json):

| Connector | Kind | Used for |
|---|---|---|
| `spotify` | app | what is playing, and playing it. macOS asks you once. With "跟着 Spotify 的声音起伏" in the menu the stage moves to a spectrum of Spotify's sound (macOS asks again; 14.4 or later); without it, to the rhythm of the lyrics |
| `codex` | plan | annotation, on your ChatGPT plan. Codex gets three tools of this app and nothing else: no shell, no files, no web |
| [`library`](connectors/library.json) | folder | Kotone's library, `~/Library/Application Support/Kotone` |
| [`lyrics`](connectors/lyrics.json) | service | the lyric and cover hosts, by name |

Each works without the others: with no Spotify a song runs silently at the pace of its lyrics (试映).

## How it is made

- `app/stage.ts` is what a stage is: a scene in window pixels, a hit test, a theme for the pane. A new one is a file in
  `app/skins/` that implements it.
- The lyric is not drawn anew as it is sung. `app/sheet.ts` lays a line out once into a texture whose channels are the letters, the
  moment each point of them is sung (by the morae of the reading), and the translation; the stages' shaders do the rest.
- Pictures are WGSL over quads; the comet is a mesh, the painting some 4000 instanced strokes that follow the edges of the cover, the
  runner a jointed figure on a 2D canvas, drawn thirty times a second.
- Frames are drawn only while something moves: a paused song costs nothing. Playing, 彗星 and 群青 take about a tenth of one core of an Apple
  M3 Max at 60 fps, 夜行 about a third (the runner).

```sh
node build.mjs kotone --app --release && open out/KotoneSankei.app
node apps/kotone/tests/run.mjs        # headless check, with a sample song, an empty library and a stand-in for Codex
```

The app brings no lyrics and no covers. The one song in it, 夜明けの便り, was written for it and is what the pictures here show.
