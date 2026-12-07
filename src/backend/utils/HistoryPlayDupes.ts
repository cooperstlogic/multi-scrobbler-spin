import dayjs, { type Dayjs } from "dayjs";
import { PARSED_FROM } from "../../core/Atomic.ts";
import type { PlayObject } from "../../core/PlaySchema.ts";

/**
 * Extra duplicate rules for plays that come from a play *history* (IE Spotify's recently-played API)
 * where each entry has only one timestamp (when the play ended) and no listened duration.
 *
 * The regular temporal comparison already matches a history play whose timestamp falls inside a live-tracked play's
 * start-to-end window (#709). These rules cover history entries that fall *outside* that window but are still the same listen:
 *
 * 1. Resumed after a long pause: the live player tracked part of the track, the player went stale during a long pause
 *    and the play was completed (it passed the scrobble threshold), then the track was resumed and finished.
 *    The history reports one play stamped at the real end, long after the live play's window.
 * 2. Restart/replay fragment: the history counts a short segment (~30s) as its own play, IE restarting or replaying a track,
 *    which the live player rightly did not scrobble because it was below the threshold.
 * 3. Fragment from just before a restart of the track that is *still playing*: the history entry ended after
 *    the current live play of the same track had already started.
 * 4. First part of a listen the live player only saw the end of: the track was paused (or moved to another device),
 *    Spotify logged the part heard so far, and the live player first saw the track when it resumed part way through.
 *    The history entry ends before that live play, which is the next play and was first seen well into the track.
 *
 * When a paused listen is later resumed, Spotify can log it more than once: a fragment some minutes into the pause
 * (inside the live play's start-to-end window, so the regular comparison dupes it) and another when the rest is played.
 * Only a history play ending *after* the live play's window counts as the end of that listen.
 * */

export interface HistoryPlayDuplicate {
    match: PlayObject
    reason: string
}

export interface HistoryPlayDuplicateContext {
    /** Plays the Source has discovered (state discovered) */
    discovered: PlayObject[]
    /** All recently processed plays for the Source, including duped plays */
    recent?: PlayObject[]
    /** Plays currently being tracked by live players (from getPlayedObject()) */
    current?: PlayObject[]
}

export interface HistoryPlayDuplicateOptions {
    /** Previous play must have ended within this many seconds for the "resumed after pause" rule. Default 12 hours */
    resumeWindow?: number
    /** History entry must end at least this many seconds after the current play's inferred start for the "still playing" rule. Default 5s */
    currentPlaySlack?: number
    /** A live play first seen at least this many seconds into the track is a resumed listen for the "first part" rule. Default 30s, the shortest play Spotify's history counts */
    resumedPosition?: number
}

const SCROBBLE_THRESHOLD_PERCENT = 0.5;
const SCROBBLE_THRESHOLD_MAX = 240;
/** A live play that last reported a position more than this many seconds before the end of the track stopped part way */
const INCOMPLETE_SLACK = 15;

const asDate = (d: unknown): Dayjs | undefined => {
    if(d === undefined || d === null) {
        return undefined;
    }
    const parsed = dayjs(d as Dayjs | string);
    return parsed.isValid() ? parsed : undefined;
}

export const playEndDate = (play: PlayObject): Dayjs | undefined => asDate(play.data.playDateCompleted ?? play.data.playDate);

const normalize = (str: string | undefined): string => (str ?? '').trim().toLocaleLowerCase();

const firstArtist = (play: PlayObject): string => {
    const artists = (play.data.artists ?? []) as (string | {name?: string})[];
    if(artists.length === 0) {
        return '';
    }
    const a = artists[0];
    return normalize(typeof a === 'string' ? a : a.name);
}

const trackName = (play: PlayObject): string => {
    const t = play.data.track as string | {name?: string} | undefined;
    return normalize(typeof t === 'string' ? t : t?.name);
}

export const isSameTrack = (a: PlayObject, b: PlayObject): boolean => {
    if(a.meta?.trackId !== undefined && a.meta.trackId === b.meta?.trackId) {
        return true;
    }
    const titleA = trackName(a);
    return titleA !== '' && titleA === trackName(b) && firstArtist(a) === firstArtist(b);
}

/** Smallest listen the live player would scrobble for a track of this duration */
export const scrobbleThreshold = (duration: number): number => Math.min(duration * SCROBBLE_THRESHOLD_PERCENT, SCROBBLE_THRESHOLD_MAX);

/** Whether a live-tracked play stopped well short of the end of the track */
export const isIncompleteLivePlay = (play: PlayObject): boolean => {
    const {duration, listenedFor, listenRanges = []} = play.data;
    if(duration === undefined || duration <= 0 || listenedFor === undefined) {
        return false;
    }
    const lastPosition = listenRanges.length > 0 ? listenRanges[listenRanges.length - 1].end?.position : undefined;
    if(lastPosition !== undefined) {
        // a fixed slack: a percentage let a pause 20s before the end of an 8 minute track count as finished
        return (duration - lastPosition) > INCOMPLETE_SLACK;
    }
    return listenedFor < duration * 0.9;
}

/** When the live play actually started, counting back from the position it was first seen at */
export const inferredStartDate = (play: PlayObject): Dayjs | undefined => {
    const ranges = play.data.listenRanges ?? [];
    if(ranges.length > 0) {
        const start = asDate(ranges[0].start?.timestamp);
        const position = ranges[0].start?.position;
        if(start !== undefined) {
            return position !== undefined ? start.subtract(position * 1000, 'ms') : start;
        }
    }
    return asDate(play.data.playDate);
}

/** The position the live play was first seen at, if it has listen ranges */
export const firstSeenPosition = (play: PlayObject): number | undefined => {
    const ranges = play.data.listenRanges ?? [];
    return ranges.length > 0 ? ranges[0].start?.position : undefined;
}

const isLivePlay = (play: PlayObject): boolean => (play.data.listenRanges ?? []).length > 0;

const isHistoryPlay = (play: PlayObject): boolean => play.meta?.parsedFrom === PARSED_FROM.backlog;

const fmt = (d: Dayjs) => d.toISOString();

/**
 * Returns the play a history play (end-stamped, no listened duration) duplicates, or undefined if it looks like a new listen.
 * */
export const findHistoryPlayDuplicate = (candidate: PlayObject, context: HistoryPlayDuplicateContext, options: HistoryPlayDuplicateOptions = {}): HistoryPlayDuplicate | undefined => {
    const {
        resumeWindow = 60 * 60 * 12,
        currentPlaySlack = 5,
        resumedPosition = 30,
    } = options;
    const {
        discovered,
        recent = [],
        current = []
    } = context;

    if(candidate.data.listenedFor !== undefined) {
        return undefined;
    }
    const candidateEnd = playEndDate(candidate);
    if(candidateEnd === undefined) {
        return undefined;
    }
    const {duration} = candidate.data;

    // 3. same track is still playing and started before this history entry ended
    for(const live of current) {
        if(!isSameTrack(live, candidate)) {
            continue;
        }
        const liveStart = inferredStartDate(live);
        if(liveStart !== undefined && candidateEnd.diff(liveStart, 'ms') > currentPlaySlack * 1000) {
            return {
                match: live,
                reason: `History play ended (${fmt(candidateEnd)}) after the currently playing Play of the same track started (${fmt(liveStart)}), so it is a fragment from before a restart`
            };
        }
    }

    const isCandidate = (p: PlayObject) => p === candidate || (candidate.id !== undefined && p.id === candidate.id);

    // 4. the next live play is the same track, first seen well into it: this is the part heard before a pause or device change
    const resumedLater = (live: PlayObject): string | undefined => {
        if(!isLivePlay(live) || !isSameTrack(live, candidate)) {
            return undefined;
        }
        const position = firstSeenPosition(live);
        const liveStart = inferredStartDate(live);
        if(position === undefined || position < resumedPosition || liveStart === undefined) {
            return undefined;
        }
        const firstSeen = liveStart.add(position * 1000, 'ms');
        if(!candidateEnd.isBefore(firstSeen) || firstSeen.diff(candidateEnd, 'ms') / 1000 > resumeWindow) {
            return undefined;
        }
        return `History play ended (${fmt(candidateEnd)}) before the next Play of the same track, which was first seen ${position.toFixed(0)}s into the track (${fmt(firstSeen)}), so it is the part heard before that listen was paused`;
    }
    for(const live of current) {
        const reason = resumedLater(live);
        if(reason !== undefined) {
            return {match: live, reason};
        }
    }
    let next: PlayObject | undefined;
    let nextEnd: Dayjs | undefined;
    for(const p of discovered) {
        if(isCandidate(p)) {
            continue;
        }
        const end = playEndDate(p);
        if(end === undefined || !end.isAfter(candidateEnd)) {
            continue;
        }
        if(nextEnd === undefined || end.isBefore(nextEnd)) {
            next = p;
            nextEnd = end;
        }
    }
    if(next !== undefined) {
        const reason = resumedLater(next);
        if(reason !== undefined) {
            return {match: next, reason};
        }
    }

    // the play discovered immediately before this one
    let previous: PlayObject | undefined;
    let previousEnd: Dayjs | undefined;
    for(const p of discovered) {
        if(isCandidate(p)) {
            continue;
        }
        const end = playEndDate(p);
        if(end === undefined || !end.isBefore(candidateEnd)) {
            continue;
        }
        if(previousEnd === undefined || end.isAfter(previousEnd)) {
            previous = p;
            previousEnd = end;
        }
    }
    if(previous === undefined || previousEnd === undefined || !isSameTrack(previous, candidate)) {
        return undefined;
    }

    // history plays of the same track after the previous play's window, including ones already duped
    const laterHistory = recent.filter(p => isHistoryPlay(p)
        && !isCandidate(p)
        && isSameTrack(p, candidate)
        && (() => {
            const end = playEndDate(p);
            return end !== undefined && end.isAfter(previousEnd) && end.isBefore(candidateEnd);
        })());

    // 2. too short after the previous play of the same track to be a second listen
    if(duration !== undefined && duration > 0) {
        const threshold = scrobbleThreshold(duration);
        let latest = previous;
        let latestEnd = previousEnd;
        for(const p of laterHistory) {
            const end = playEndDate(p);
            if(end !== undefined && end.isAfter(latestEnd)) {
                latest = p;
                latestEnd = end;
            }
        }
        const sinceLatest = candidateEnd.diff(latestEnd, 'ms') / 1000;
        if(sinceLatest < threshold) {
            return {
                match: latest,
                reason: `History play ended ${sinceLatest.toFixed(0)}s after the previous Play of the same track, less than the scrobble threshold (${threshold.toFixed(0)}s), so it cannot be a second listen`
            };
        }
    }

    const gap = candidateEnd.diff(previousEnd, 'ms') / 1000;

    // 1. previous live play stopped part way (paused) and no history play after its window has reported its end yet
    if(gap <= resumeWindow && isIncompleteLivePlay(previous)) {
        const alreadyReported = laterHistory.length > 0;
        if(!alreadyReported) {
            return {
                match: previous,
                reason: `Previous Play of the same track stopped part way (listened ${previous.data.listenedFor?.toFixed(0)}s of ${previous.data.duration?.toFixed(0)}s) and this is the first history play after it, so it is the same listen resumed after a pause`
            };
        }
    }

    return undefined;
}
