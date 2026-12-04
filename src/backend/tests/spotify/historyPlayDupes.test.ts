import { describe, it } from 'mocha';
import { expect } from 'chai';
import dayjs from 'dayjs';
import { PARSED_FROM, SCROBBLE_TS_SOC_END } from '../../../core/Atomic.ts';
import type { PlayObject } from '../../../core/PlaySchema.ts';
import { findHistoryPlayDuplicate } from '../../utils/HistoryPlayDupes.ts';

// Real cases from a Spotify source (timestamps -08:00), see FoxxMD/multi-scrobbler#828

let nextId = 1;

const track = (name: string, artist: string, duration: number, trackId?: string) => ({name, artist, duration, trackId});
type Track = ReturnType<typeof track>;

/** A play the live player tracked */
const livePlay = (t: Track, start: string, completed: string, ranges: [string, number, string, number][], listenedFor?: number): PlayObject => ({
    id: nextId++,
    data: {
        track: {name: t.name},
        artists: [{name: t.artist}],
        duration: t.duration,
        playDate: dayjs(start),
        playDateCompleted: dayjs(completed),
        listenedFor: listenedFor ?? ranges.reduce((acc, [, sp, , ep]) => acc + (ep - sp), 0),
        listenRanges: ranges.map(([st, sp, et, ep]) => ({start: {timestamp: dayjs(st), position: sp}, end: {timestamp: dayjs(et), position: ep}})),
    },
    meta: {source: 'Spotify', trackId: t.trackId, parsedFrom: PARSED_FROM.player, scrobbleTsSOC: SCROBBLE_TS_SOC_END}
} as unknown as PlayObject);

/** A play from Spotify's recently-played history: one timestamp, when it ended */
const historyPlay = (t: Track, playedAt: string): PlayObject => ({
    id: nextId++,
    data: {
        track: {name: t.name},
        artists: [{name: t.artist}],
        duration: t.duration,
        playDate: dayjs(playedAt),
        playDateCompleted: dayjs(playedAt),
    },
    meta: {source: 'Spotify', trackId: t.trackId, parsedFrom: PARSED_FROM.backlog, scrobbleTsSOC: SCROBBLE_TS_SOC_END}
} as unknown as PlayObject);

const stars = track('The Stars of Track and Field', 'Belle and Sebastian', 288.293, 'stars');
const mountainJam = track('Mountain Jam', 'Allman Brothers Band', 2023, 'mj');
const greenOnions = track('Green Onions', "Booker T. & The MG's", 172.613, 'go');
const goneOff = track('Gone Off', 'Dinosaur Jr.', 213.125, 'goneoff');
const couldHappen = track('It Could Happen To You', 'Keith Jarrett Trio', 698.16, 'ichty');
const other = track('Clam Along', 'Someone Else', 288, 'other');

describe('Spotify history play duplicates', function () {

    describe('Resumed after a long pause', function () {

        it('matches the history play of a paused, completed live play (Stars of Track and Field)', function () {
            const live = livePlay(stars, '2026-11-24T21:29:21-08:00', '2026-11-24T21:44:20-08:00', [['2026-11-24T21:29:21-08:00', 1, '2026-11-24T21:32:47-08:00', 206.365]], 205.365);
            const candidate = historyPlay(stars, '2026-11-24T22:21:00-08:00');
            const res = findHistoryPlayDuplicate(candidate, {discovered: [live], recent: [live]});
            expect(res?.match).to.equal(live);
        });

        it('matches a resume more than a track length later (Mountain Jam)', function () {
            const live = livePlay(mountainJam, '2026-11-29T14:53:10-08:00', '2026-11-29T15:10:44-08:00', [['2026-11-29T14:53:10-08:00', 1, '2026-11-29T14:59:12-08:00', 362.988]], 361.988);
            const candidate = historyPlay(mountainJam, '2026-11-29T16:22:41-08:00');
            const res = findHistoryPlayDuplicate(candidate, {discovered: [live], recent: [live]});
            expect(res?.match).to.equal(live);
        });

        it('does not match once history already reported the paused play, so a later replay counts (Gone Off 09:11 then 10:49)', function () {
            const live = livePlay(goneOff, '2026-12-02T08:58:23-08:00', '2026-12-02T09:11:06-08:00', [['2026-12-02T08:58:23-08:00', 1, '2026-12-02T09:00:36-08:00', 134.557]], 133.557);
            const reported = historyPlay(goneOff, '2026-12-02T09:09:41-08:00');
            const candidate = historyPlay(goneOff, '2026-12-02T10:49:02-08:00');
            const res = findHistoryPlayDuplicate(candidate, {discovered: [live], recent: [live, reported]});
            expect(res).to.be.undefined;
        });

        it('does not match when another track was discovered in between', function () {
            const live = livePlay(stars, '2026-11-24T21:29:21-08:00', '2026-11-24T21:44:20-08:00', [['2026-11-24T21:29:21-08:00', 1, '2026-11-24T21:32:47-08:00', 206.365]], 205.365);
            const between = livePlay(other, '2026-11-24T21:50:00-08:00', '2026-11-24T21:54:48-08:00', [['2026-11-24T21:50:00-08:00', 0, '2026-11-24T21:54:48-08:00', 288]]);
            const candidate = historyPlay(stars, '2026-11-24T22:21:00-08:00');
            const res = findHistoryPlayDuplicate(candidate, {discovered: [live, between], recent: [live, between]});
            expect(res).to.be.undefined;
        });

        it('does not match a replay after a live play that was finished', function () {
            const live = livePlay(stars, '2026-11-24T21:29:21-08:00', '2026-11-24T21:34:10-08:00', [['2026-11-24T21:29:21-08:00', 0, '2026-11-24T21:34:09-08:00', 288.293]]);
            const candidate = historyPlay(stars, '2026-11-24T21:39:00-08:00');
            const res = findHistoryPlayDuplicate(candidate, {discovered: [live], recent: [live]});
            expect(res).to.be.undefined;
        });

        it('does not match a paused play resumed after the resume window', function () {
            const live = livePlay(stars, '2026-11-24T21:29:21-08:00', '2026-11-24T21:44:20-08:00', [['2026-11-24T21:29:21-08:00', 1, '2026-11-24T21:32:47-08:00', 206.365]], 205.365);
            const candidate = historyPlay(stars, '2026-11-25T12:00:00-08:00');
            const res = findHistoryPlayDuplicate(candidate, {discovered: [live], recent: [live]});
            expect(res).to.be.undefined;
        });
    });

    describe('Restart or replay fragment', function () {

        it('matches a history play ending less than the scrobble threshold after a full live play (Green Onions)', function () {
            const live = livePlay(greenOnions, '2026-11-27T07:28:23-08:00', '2026-11-27T07:31:10-08:00', [['2026-11-27T07:28:23-08:00', 5.566, '2026-11-27T07:31:09-08:00', 172.613]], 167.047);
            const candidate = historyPlay(greenOnions, '2026-11-27T07:32:03-08:00');
            const res = findHistoryPlayDuplicate(candidate, {discovered: [live], recent: [live]});
            expect(res?.match).to.equal(live);
        });

        it('matches the second of two history plays 59s apart, keeping the first (Gone Off 10:49 and 10:50)', function () {
            const first = historyPlay(goneOff, '2026-12-02T10:49:02-08:00');
            const candidate = historyPlay(goneOff, '2026-12-02T10:50:01-08:00');
            const res = findHistoryPlayDuplicate(candidate, {discovered: [first], recent: [first]});
            expect(res?.match).to.equal(first);
        });

        it('does not match a full back-to-back replay', function () {
            const live = livePlay(greenOnions, '2026-11-27T07:28:23-08:00', '2026-11-27T07:31:10-08:00', [['2026-11-27T07:28:23-08:00', 5.566, '2026-11-27T07:31:09-08:00', 172.613]], 167.047);
            const candidate = historyPlay(greenOnions, '2026-11-27T07:34:05-08:00');
            const res = findHistoryPlayDuplicate(candidate, {discovered: [live], recent: [live]});
            expect(res).to.be.undefined;
        });
    });

    describe('Fragment before a restart of the track still playing', function () {

        it('matches a history play ending after the current play started (It Could Happen To You)', function () {
            // first seen 12:15:10 at position 28.25s => started ~12:14:42
            const current = livePlay(couldHappen, '2026-12-02T12:15:10-08:00', '2026-12-02T12:15:38-08:00', [['2026-12-02T12:15:10.754-08:00', 28.254, '2026-12-02T12:15:38-08:00', 55.5]]);
            const candidate = historyPlay(couldHappen, '2026-12-02T12:14:53-08:00');
            const res = findHistoryPlayDuplicate(candidate, {discovered: [], recent: [], current: [current]});
            expect(res?.match).to.equal(current);
        });

        it('does not match a history play that ended before the current replay started (repeat)', function () {
            const current = livePlay(couldHappen, '2026-12-02T12:26:25-08:00', '2026-12-02T12:26:40-08:00', [['2026-12-02T12:26:25-08:00', 3, '2026-12-02T12:26:40-08:00', 18]]);
            const candidate = historyPlay(couldHappen, '2026-12-02T12:26:23-08:00');
            const res = findHistoryPlayDuplicate(candidate, {discovered: [], recent: [], current: [current]});
            expect(res).to.be.undefined;
        });

        it('ignores a current play of a different track', function () {
            const current = livePlay(other, '2026-12-02T12:15:10-08:00', '2026-12-02T12:15:38-08:00', [['2026-12-02T12:15:10-08:00', 28, '2026-12-02T12:15:38-08:00', 56]]);
            const candidate = historyPlay(couldHappen, '2026-12-02T12:14:53-08:00');
            const res = findHistoryPlayDuplicate(candidate, {discovered: [], recent: [], current: [current]});
            expect(res).to.be.undefined;
        });
    });

    it('ignores plays that have a listened duration (not from history)', function () {
        const live = livePlay(greenOnions, '2026-11-27T07:28:23-08:00', '2026-11-27T07:31:10-08:00', [['2026-11-27T07:28:23-08:00', 5.566, '2026-11-27T07:31:09-08:00', 172.613]], 167.047);
        const candidate = livePlay(greenOnions, '2026-11-27T07:31:20-08:00', '2026-11-27T07:32:03-08:00', [['2026-11-27T07:31:20-08:00', 0, '2026-11-27T07:32:03-08:00', 43]]);
        const res = findHistoryPlayDuplicate(candidate, {discovered: [live], recent: [live]});
        expect(res).to.be.undefined;
    });

    it('matches by artist and title when track ids differ', function () {
        const live = livePlay({...greenOnions, trackId: 'a'}, '2026-11-27T07:28:23-08:00', '2026-11-27T07:31:10-08:00', [['2026-11-27T07:28:23-08:00', 5.566, '2026-11-27T07:31:09-08:00', 172.613]], 167.047);
        const candidate = historyPlay({...greenOnions, trackId: 'b'}, '2026-11-27T07:32:03-08:00');
        const res = findHistoryPlayDuplicate(candidate, {discovered: [live], recent: [live]});
        expect(res?.match).to.equal(live);
    });
});
