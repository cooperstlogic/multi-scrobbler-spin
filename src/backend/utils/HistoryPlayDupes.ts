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
}

const SCROBBLE_THRESHOLD_PERCENT = 0.5;
const SCROBBLE_THRESHOLD_MAX = 240;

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
        return (duration - lastPosition) > Math.max(10, duration * 0.05);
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

const fmt = (d: Dayjs) => d.toISOString();

/**
 * Returns the play a history play (end-stamped, no listened duration) duplicates, or undefined if it looks like a new listen.
 * */
export const findHistoryPlayDuplicate = (candidate: PlayObject, context: HistoryPlayDuplicateContext, options: HistoryPlayDuplicateOptions = {}): HistoryPlayDuplicate | undefined => {
    const {
        resumeWindow = 60 * 60 * 12,
        currentPlaySlack = 5,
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

    // the play discovered immediately before this one
    let previous: PlayObject | undefined;
    let previousEnd: Dayjs | undefined;
    for(const p of discovered) {
        if(candidate.id !== undefined && p.id === candidate.id) {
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

    const gap = candidateEnd.diff(previousEnd, 'ms') / 1000;

    // 2. too short after the previous play of the same track to be a second listen
    if(duration !== undefined && duration > 0) {
        const threshold = scrobbleThreshold(duration);
        if(gap < threshold) {
            return {
                match: previous,
                reason: `History play ended ${gap.toFixed(0)}s after the previous Play of the same track, less than the scrobble threshold (${threshold.toFixed(0)}s), so it cannot be a second listen`
            };
        }
    }

    // 1. previous live play stopped part way (paused) and nothing in the history has reported its end yet
    if(gap <= resumeWindow && isIncompleteLivePlay(previous)) {
        const previousStart = asDate(previous.data.playDate) ?? previousEnd;
        const alreadyReported = recent.some(p => p.meta?.parsedFrom === PARSED_FROM.backlog
            && (candidate.id === undefined || p.id !== candidate.id)
            && isSameTrack(p, candidate)
            && (() => {
                const end = playEndDate(p);
                return end !== undefined && !end.isBefore(previousStart) && end.isBefore(candidateEnd);
            })());
        if(!alreadyReported) {
            return {
                match: previous,
                reason: `Previous Play of the same track stopped part way (listened ${previous.data.listenedFor?.toFixed(0)}s of ${previous.data.duration?.toFixed(0)}s) and this is the first history play after it, so it is the same listen resumed after a pause`
            };
        }
    }

    return undefined;
}
