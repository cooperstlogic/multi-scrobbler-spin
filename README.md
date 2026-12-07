> [!NOTE]
> **This is a fork of [multi-scrobbler](https://github.com/FoxxMD/multi-scrobbler)**, maintained for [spin](https://spin.logicshop.press), a self-hosted listening history site. It carries one fix plus security patches to its dependencies, rebased onto each upstream release, for as long as upstream doesn't have it; once it does, spin goes back to the official image. The original README follows below the line.

# multi-scrobbler-spin

## Why fork

Spotify's recently-played history stamps each play when it ended and counts any segment of about 30 seconds as a play. multi-scrobbler checks that history every 15 minutes to catch plays its live tracking missed, and its duplicate check only matches a history play that falls inside the live play's own start-to-end window ([#709](https://github.com/FoxxMD/multi-scrobbler/issues/709)). Listens that were paused for a long time or restarted land outside that window, so they were scrobbled twice. Reported upstream as [#828](https://github.com/FoxxMD/multi-scrobbler/issues/828).

## What's different from multi-scrobbler 0.21.4

One fix, on the `spin` branch. For a Spotify history play that the regular comparison didn't match, it's a duplicate when:

- **Resumed after a long pause:** the play before it is the same track, was tracked live, stopped more than 15 seconds before the end, and no history play after that live play's window has reported it yet. (A paused listen can leave a fragment inside the window, about 9 minutes into the pause; that one doesn't count as the end.)
- **Restart or replay fragment:** it ended less than the scrobble threshold (half the track, at most 4 minutes) after the previous play of the same track, counting history plays already duped.
- **Fragment before a restart:** the same track is still playing and started before this history play ended.
- **First part of a resumed listen** (since `0.21.4-spin.5`): the next live play is the same track and was first seen 30 seconds or more into it, so this history play is the part heard before a pause or a move to another device.

A real back-to-back replay still counts. The rules are in [`src/backend/utils/HistoryPlayDupes.ts`](src/backend/utils/HistoryPlayDupes.ts), with tests built from real plays in [`src/backend/tests/spotify/historyPlayDupes.test.ts`](src/backend/tests/spotify/historyPlayDupes.test.ts). Duped plays show the rule that matched in their events on the dashboard.

**Dependency security fixes:** the fork patches vulnerable runtime dependencies itself rather than waiting for an upstream release (2026-12-06, in `0.21.4-spin.2`): `cross-spawn`, `ws` and `glob` bumped, `gaxios` held at 6.3.0 (the last version before it pulled in a vulnerable `uuid`), and `overrides` that move `gotify` to `got` 11.8.6 and `dbus-ts` to `xml2js` 0.6.2. `0.21.4-spin.3` adds `npm audit fix` for dev and frontend dependencies (`react-router` and `vite`, which ship in the web UI, plus `handlebars`, `js-yaml`, `postcss` and others). `0.21.4-spin.4` moves the dev tools up a major (`mocha` 12, `@faker-js/faker` 10), overrides `glob` 14 and `minimatch` 11 under `mocha` and Storybook's docgen plugin and `linkify-it` 5 under `ansi-to-react` (which ships in the web UI), and fixes four CodeQL findings: the dashboard log session cookie now gets `httpOnly`, `sameSite` and the same `Secure` setting as the auth cookies, the Jellyfin web link un-escapes every `%23`, a teal.fm test that replaced a string with itself, and the docs workflow's token permissions. `0.21.4-spin.6` clears the last two: `overrides` move `kodi-api` and `rpc-websocket-client` to `uuid` 11.1.1 (a patch points `rpc-websocket-client`'s old `uuid/v1` import at `uuid`'s `v1` export) and `@foxxmd/chromecast-client` to `zod` 4 with `zod-validation-error` 5 (it only uses basic schema APIs). `npm audit` reports no vulnerabilities.

**What hasn't changed:** configuration, the database and everything else. Switching between this fork and the official image works in either direction.

## Branches

- `spin`: the latest release tag plus the fix. Builds are tagged `<release>-spin.N`. Protected (since 2026-12-06): changes land through pull requests (squash or rebase, linear history), and both `spin tests` checks must pass: `Test` (the test suite) and `Docker image builds` (the full image, which also type-checks the backend and builds the web UI). Force-pushes and deletion are blocked.
- New upstream releases are the exception: `spin` is rebased onto the new release tag. The rebase is tested on a branch first; then the `spin` ruleset is switched off for the one force-push and switched straight back on.
- `master`: mirrors upstream (no force-pushes or deletion). Tags can't be moved or deleted.

Dependabot alerts and security-fix PRs are on; routine version updates are not (they arrive with upstream releases). Each rebase drops the fork's dependency bumps that the new release already covers. The inherited workflows that publish images and docs are disabled.

## Using it

There's no published image; build your own:

```bash
git clone -b spin https://github.com/cooperstlogic/multi-scrobbler-spin && cd multi-scrobbler-spin
docker build --build-arg APP_BUILD_VERSION=0.21.4-spin.1 -t multi-scrobbler-spin .
```

Run it exactly like multi-scrobbler; see the original instructions below and [docs.multi-scrobbler.app](https://docs.multi-scrobbler.app).

Issues with the fix belong in [#828](https://github.com/FoxxMD/multi-scrobbler/issues/828); anything else about multi-scrobbler belongs [upstream](https://github.com/FoxxMD/multi-scrobbler/issues). multi-scrobbler is by [FoxxMD](https://github.com/FoxxMD) under the [MIT license](LICENSE); this fork keeps that license.

---

# multi-scrobbler

[![Latest Release](https://img.shields.io/github/v/release/foxxmd/multi-scrobbler)](https://github.com/FoxxMD/multi-scrobbler/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Docker Pulls](https://img.shields.io/docker/pulls/foxxmd/multi-scrobbler)](https://hub.docker.com/r/foxxmd/multi-scrobbler)
[![Docs](https://img.shields.io/badge/Read%20The%20Docs-1082c2)](https://docs.multi-scrobbler.app/)


<img src="/assets/icon.png" align="right"
alt="multi-scrobbler logo" width="180" height="180">

A dockerized app that monitors your music listening activity from *everywhere* and scrobbles it *anywhere*.

* Supports scrobbling from many [**Sources**](https://docs.multi-scrobbler.app/configuration/sources)
    * [Apple Music](https://docs.multi-scrobbler.app/configuration/sources/applemusic/?configType=file)
    * [Azuracast](https://docs.multi-scrobbler.app/configuration/sources/azuracast)
    * [Deezer](https://docs.multi-scrobbler.app/configuration/sources/deezer)
    * [Google Cast (Chromecast)](https://docs.multi-scrobbler.app/configuration/sources/google-cast)
    * [Icecast](https://docs.multi-scrobbler.app/configuration/sources/icecast)
    * [Jellyfin](https://docs.multi-scrobbler.app/configuration/sources/jellyfin)
    * [JRiver](https://docs.multi-scrobbler.app/configuration/sources/jriver)
    * [Kodi](https://docs.multi-scrobbler.app/configuration/sources/kodi)
    * [Koito](https://docs.multi-scrobbler.app/configuration/sources/koito-source)
    * [Last.fm](https://docs.multi-scrobbler.app/configuration/sources/lastfm-source)
    * [Last.fm (Endpoint)](https://docs.multi-scrobbler.app/configuration/sources/lastfm-endpoint)
    * [Libre.fm](https://docs.multi-scrobbler.app/configuration/sources/librefm-source)
    * [ListenBrainz](https://docs.multi-scrobbler.app/configuration/sources/listenbrainz-source)
    * [ListenBrainz (Endpoint)](https://docs.multi-scrobbler.app/configuration/sources/listenbrainz-endpoint) (Home Assistant, Navidrome, TIDAL Hi-Fi)
    * [Maloja](https://docs.multi-scrobbler.app/configuration/sources/maloja)
    * [Mixcloud](https://docs.multi-scrobbler.app/configuration/sources/mixcloud)
    * [Mopidy](https://docs.multi-scrobbler.app/configuration/sources/mopidy)
    * [MPD (Music Player Daemon)](https://docs.multi-scrobbler.app/configuration/sources/mpd)
    * [MPRIS (Linux Desktop)](https://docs.multi-scrobbler.app/configuration/sources/mpris)
    * [Musikcube](https://docs.multi-scrobbler.app/configuration/sources/musikcube)
    * [Music Assistant](https://docs.multi-scrobbler.app/configuration/sources/listenbrainz-endpoint#music-assistant)
    * [Plex](https://docs.multi-scrobbler.app/configuration/sources/plex)
    * [Rocksky](https://docs.multi-scrobbler.app/configuration/sources/rocksky-source)
    * [Sonos](https://docs.multi-scrobbler.app/configuration/sources/sonos)
    * [Spotify](https://docs.multi-scrobbler.app/configuration/sources/spotify)
    * [Subsonic-compatible APIs](https://docs.multi-scrobbler.app/configuration/sources/subsonic) (like [Navidrome](https://www.navidrome.org/) and [Gonic](https://github.com/sentriz/gonic))
    * [teal.fm](https://docs.multi-scrobbler.app/configuration/sources/tealfm-source)
    * [WebScrobbler](https://docs.multi-scrobbler.app/configuration/sources/webscrobbler)
    * [VLC](https://docs.multi-scrobbler.app/configuration/sources/vlc)
    * [Yamaha MusicCast](https://docs.multi-scrobbler.app/configuration/sources/yamaha-musiccast)
    * [Youtube Music](https://docs.multi-scrobbler.app/configuration/sources/youtube-music)
* Supports scrobbling to many [**Clients**](https://docs.multi-scrobbler.app/configuration/clients)
    * [Blackbox](https://docs.multi-scrobbler.app/configuration/clients/blackbox)
    * [Discord](https://docs.multi-scrobbler.app/configuration/clients/discord) (Now Playing)
    * [Koito](https://docs.multi-scrobbler.app/configuration/clients/koito)
    * [Last.fm](https://docs.multi-scrobbler.app/configuration/clients/lastfm)
    * [Libre.fm](https://docs.multi-scrobbler.app/configuration/clients/librefm)
    * [ListenBrainz](https://docs.multi-scrobbler.app/configuration/clients/listenbrainz)
    * [Maloja](https://docs.multi-scrobbler.app/configuration/clients/maloja)
    * [Rocksky](https://docs.multi-scrobbler.app/configuration/clients/rocksky)
    * [teal.fm](https://docs.multi-scrobbler.app/configuration/clients/tealfm)
* Monitor status of Sources and Clients using [webhooks (Gotify, Ntfy, Apprise)](https://docs.multi-scrobbler.app/configuration#webhook-configurations), [healthcheck endpoints](https://docs.multi-scrobbler.app/configuration#health-endpoint), or [prometheus metrics](https://docs.multi-scrobbler.app/configuration/#prometheus).
* Supports [Now Playing](https://docs.multi-scrobbler.app/configuration/clients#now-playing) for scrobble Clients
* Supports configuring for single or multiple users (scrobbling for your friends and family!)
* Mobile-friendly web interface for stats, control, scrobble audit trail, and logs
* Graceful network and client failure handling (queued scrobbles that auto-retry)
* Smart handling of credentials (persistent, authorization through app)
* Easy configuration through [ENVs or JSON](ttps://foxxmd.github.io/multi-scrobbler/configuration#configuration-types)
* Modify data before scrobbling with [regular expression or search patterns](https://docs.multi-scrobbler.app/configuration/transforms)
* Install using [Docker images for x86/ARM](https://docs.multi-scrobbler.app/installation#docker) or [locally with NodeJS](https://docs.multi-scrobbler.app/installation#nodejs)

[**Quick Start Guide**](https://docs.multi-scrobbler.app//quickstart)

<img src="/docsite/public/img/msDash.png" width="800">

<details>

<summary>More Screenshots</summary>

<div align="center">

<p>
<img src="/docsite/public/img/msDetails.png" width="395">
<img src="/docsite/public/img/msPlayDetails.png" width="395">
</p>
<p>
<img src="/docsite/public/img/msTransform.png" width="395">
<img src="/docsite/public/img/msClientTimeline.png" width="395">
</p>
<p>
<img src="/docsite/public/img/msDashMobile.png" width="395">
<img src="/docsite/public/img/msDetailsMobile.png" width="395">
</p>

</div>

</details>

**Why should I use this over a browser extension and/or mobile app scrobbler?**

* **Platform independent** -- Because multi-scrobbler communicates directly with service APIs it will scrobble everything you play regardless of where you play it. No more need for apps on every platform you use!
* **Open-source** -- Get peace of mind knowing exactly how your personal data is being handled.
* **Track your activity regardless of where you listen** -- Scrobble from many Sources to one Client with ease and without duplicating tracks.
* **Manage scrobbling for others** -- Scrobble for your friends and family without any setup on their part. Easily silo sources to specific clients to keep plays separate.

**But I already scrobble my music to Last.fm/ListenBrainz, is multi-scrobbler for me?**

Yes! You can use [Last.fm as a **Source**](https://docs.multi-scrobbler.app/configuration/sources/lastfm-source) or [Listenbrainz as a **Source**](https://docs.multi-scrobbler.app/configuration/sources/listenbrainz-source) to forward scrobbles from your profile to any other Client! That way you can keep your current scrobble setup as-is but still get the benefit of capturing your data to a self-hosted location.

## How Does multi-scrobbler (MS) Work?

You set up [configurations](https://docs.multi-scrobbler.app/configuration) for one or more [**Sources**](https://docs.multi-scrobbler.app/configuration/sources) and one or more [**Clients**](https://docs.multi-scrobbler.app/configuration/clients). MS monitors all of your configured **Sources**. When new tracks are played by a Source MS grabs that information and then sends it (scrobbles it) to all **Clients** that Source is configured to forward to.

### Source

A [**Source**](https://docs.multi-scrobbler.app/configuration/sources) is a data source that contains information about music you are playing or have listened to, such as: a desktop player, web music player, or cloud music service. Examples are **Spotify, Jellyfin, Plex, Youtube Music, Navidrome**, etc...

Source configurations consist of:

* A friendly name.
* Any data needed to communicate or authenticate with the Source.
* An optional list of Client names that the Source should scrobble to. If omitted the Source also scrobbles to all configured Clients.

### Client

A [**Client**](https://docs.multi-scrobbler.app/configuration/clients) is an application that stores the historical information about what music you have played (scrobbles). Examples are **Koito, Last.fm, Listenbrainz**...

Client configurations consist of:

* A friendly name.
* Any data needed to communicate or authenticate with the Client.

## Quick Start

[See the **Quick Start Guide**](https://docs.multi-scrobbler.app/quickstart)

## Installation

[See the **Installation** documentation](https://docs.multi-scrobbler.app/installation)

## Configuration

[See the **Configuration** documentation](https://docs.multi-scrobbler.app/configuration)

## Usage

A status page with statistics, recent logs, and some runtime configuration options can be found at

```
http://localhost:9078
```
Output is also provided to stdout/stderr as well as file if specified in configuration.

On first startup you may need to authorize Spotify and/or Last.fm by visiting the callback URL (which can also be accessed from the status page). Visit the status page above to find the applicable link to trigger this.

## Help/FAQ

Having issues with connections or configuration? Check the [FAQ](https://docs.multi-scrobbler.app/FAQ) before creating an issue!

## Development

[Detailed architecture and development guides for Sources/Clients](https://docs.multi-scrobbler.app/development/dev-common)

## License

MIT
